# game3_pogopainter.py  –  Pogo Painter  (headless)
#
# Crash Bash-inspired 8x8 tile-painting pogo arena:
#   • 2–4 players (Free-for-All or 2v2 Teams).
#   • Arena divided into 64 squares (8 x 8).
#   • All players start with score = 0.
#   • Match duration = 1:30 (90 seconds / 5400 ticks at 60 tps).
#   • Players bounce continuously on their tiles; landing on or stabbing (action/jump)
#     a square paints it their color.
#   • Purple '!' crates spawn on the grid – stabbing one gives +1 bonus crate score
#     and paints the tile with a sparkle burst.
#   • Arrow pickups (up/down/left/right) spawn on the grid – stabbing one shoots a
#     color line in that direction, painting every square in the line to your color.
#   • Individual score = tiles currently painted in your color + crate bonus score.
#   • In 2v2 Team mode, each team's score is the sum of its two players' scores.
#   • When the 1:30 timer expires, the player (or team) with the highest score wins.
#
# No pygame.display / pygame.draw / pygame.Surface anywhere.

import math
import random
from base_game import BaseHeadlessGame, InputState

# ── constants ─────────────────────────────────────────────────────────

GRID_SIZE            = 8                     # 8 x 8 = 64 squares
TILE_SIZE            = 56                    # px per tile
GRID_W               = GRID_SIZE * TILE_SIZE # 448 px
GRID_H               = GRID_SIZE * TILE_SIZE # 448 px
GRID_X               = (800 - GRID_W) // 2   # 176 px (centered)
GRID_Y               = 104                   # leaves top HUD strip 0..104

MATCH_DURATION_SECS  = 90                    # 1:30 minutes
MATCH_DURATION_TICKS = MATCH_DURATION_SECS * 60

PLAYER_SIZE          = 36
PLAYER_SPEED         = 4.6                   # px/tick
PLAYER_STUN_TICKS    = 28                    # brief knockback stun on stomp bump
POGO_CYCLE_TICKS     = 26                    # ticks per natural bounce
POGO_HEIGHT          = 26.0                  # peak virtual hop height (px)
STAB_COOLDOWN_TICKS  = 18                    # ticks between active stab/stomps

CRATE_MAX            = 8
CRATE_SPAWN_LO       = 90                    # ~1.5 s
CRATE_SPAWN_HI       = 180                   # ~3.0 s
CRATE_SCORE_BONUS    = 1                     # score gained when stabbing a '!' crate

ARROW_MAX            = 2
ARROW_SPAWN_LO       = 240                   # ~4.0 s
ARROW_SPAWN_HI       = 420                   # ~7.0 s
ARROW_DIRS           = ("up", "down", "left", "right")

# Crash Bash-inspired default palette (Crimson, Cobalt, Emerald, Gold)
DEFAULT_COLORS       = ["#D93838", "#3B4FE0", "#2EA043", "#D4A926"]
DEFAULT_SKINS        = ["bandicoot", "doctor", "koala", "dino"]
TEAM_COLORS          = {"A": "#E05050", "B": "#5080E0"}

ARROW_TURN_INTERVAL_TICKS = 2 * 60  # 2 seconds at 60 ticks per second
ARROW_DIRECTION_CYCLE = ("left", "up", "right", "down")
def _tile_center(col: int, row: int) -> tuple[float, float]:
    return (
        GRID_X + (col + 0.5) * TILE_SIZE,
        GRID_Y + (row + 0.5) * TILE_SIZE,
    )


def _pos_to_tile(cx: float, cy: float) -> tuple[int, int]:
    col = int((cx - GRID_X) // TILE_SIZE)
    row = int((cy - GRID_Y) // TILE_SIZE)
    col = max(0, min(GRID_SIZE - 1, col))
    row = max(0, min(GRID_SIZE - 1, row))
    return (col, row)


def _spawn_tile(number: int) -> tuple[int, int]:
    if number == 1: return (1, 1)
    if number == 2: return (6, 6)
    if number == 3: return (1, 6)
    return (6, 1)


def _format_timer(secs_left: float) -> str:
    s = max(0, int(math.ceil(secs_left)))
    return f"{s // 60:02d}:{s % 60:02d}"


# ── data classes ──────────────────────────────────────────────────────

class PogoPlayer:
    def __init__(self, player_id: str, number: int, color: str, name: str, skin: str = "bandicoot"):
        self.player_id    = player_id
        self.number       = number
        self.color        = color
        self.name         = name
        self.skin         = skin
        self.size         = PLAYER_SIZE

        col, row          = _spawn_tile(number)
        cx, cy            = _tile_center(col, row)
        self.x            = float(cx - self.size / 2)
        self.y            = float(cy - self.size / 2)
        self.facing       = "right" if col < GRID_SIZE // 2 else "left"

        # Score breakdown (always starts at 0)
        self.tiles_owned  = 0
        self.crate_score  = 0
        self.score        = 0
        self.eliminated   = False

        # Pogo bounce & stab state
        self.pogo_phase   = (number - 1) * (math.pi / 2)  # staggered hops
        self.pogo_z       = 0.0
        self.stab_timer   = 0       # ticks remaining in active stomp/stab flash
        self.stab_cd      = 0       # cooldown before next manual stab
        self.stun_ticks   = 0
        self.last_tile    = (col, row)
        self.is_stabbing  = False

    @property
    def cx(self) -> float: return self.x + self.size / 2

    @property
    def cy(self) -> float: return self.y + self.size / 2

    def to_dict(self) -> dict:
        return {
            "player_id":   self.player_id,
            "number":      self.number,
            "name":        self.name,
            "color":       self.color,
            "skin":        self.skin,
            "x":           round(self.x, 1),
            "y":           round(self.y, 1),
            "size":        self.size,
            "facing":      self.facing,
            "score":       self.score,
            "tiles_owned": self.tiles_owned,
            "crate_score": self.crate_score,
            "eliminated":  self.eliminated,
            "pogo_z":      round(self.pogo_z, 1),
            "is_stabbing": self.is_stabbing,
            "stunned":     self.stun_ticks > 0,
        }


class PogoCrate:
    _ctr = 0

    def __init__(self, col: int, row: int):
        PogoCrate._ctr += 1
        self.crate_id = f"pgc_{PogoCrate._ctr}"
        self.col      = col
        self.row      = row

    def to_dict(self) -> dict:
        return {"crate_id": self.crate_id, "col": self.col, "row": self.row}


class PogoArrow:
    _ctr = 0

    def __init__(self, col: int, row: int, direction: str):
        PogoArrow._ctr += 1
        self.arrow_id  = f"pga_{PogoArrow._ctr}"
        self.col       = col
        self.row       = row
        self.direction = direction
        self.direction_ticks = ARROW_TURN_INTERVAL_TICKS

    def update_direction(self):
        self.direction_ticks -= 1
        if self.direction_ticks <= 0:
            current_index = ARROW_DIRECTION_CYCLE.index(self.direction)
            next_index = (current_index + 1) % len(ARROW_DIRECTION_CYCLE)
            self.direction = ARROW_DIRECTION_CYCLE[next_index]
            self.direction_ticks = ARROW_TURN_INTERVAL_TICKS

    def to_dict(self) -> dict:
        return {
            "arrow_id":  self.arrow_id,
            "col":       self.col,
            "row":       self.row,
            "direction": self.direction,
        }
# ── main game class ───────────────────────────────────────────────────

class PogoPainterGame(BaseHeadlessGame):
    """
    8x8 (64-square) pogo-painting game inspired by Crash Bash's Pogo Painter.
    Supports 2–4 players, Free-for-All and 2v2 Team Mode, 1:30 match timer.
    """

    def __init__(self, game_id: str, player_ids: list, config: dict = None):
        super().__init__(game_id, player_ids, config)

        cfg_colors = self.config.get("colors", {})
        cfg_skins  = self.config.get("skins", {})
        cfg_names  = self.config.get("names", {})
        cfg_slots  = self.config.get("slot_numbers", {})
        cfg_teams  = self.config.get("teams")

        self._names: dict[str, str] = dict(cfg_names)
        self.team_mode: bool = bool(cfg_teams and len(self.player_ids) == 4)
        self.teams_cfg: dict[str, list[str]] = cfg_teams if self.team_mode else {}

        # Players start with score = 0
        self.players: dict[str, PogoPlayer] = {}
        for idx, pid in enumerate(self.player_ids):
            slot_num = cfg_slots.get(pid, idx + 1)
            color    = cfg_colors.get(pid, DEFAULT_COLORS[(slot_num - 1) % len(DEFAULT_COLORS)])
            name     = cfg_names.get(pid, f"P{slot_num}")
            skin     = cfg_skins.get(pid, DEFAULT_SKINS[(slot_num - 1) % len(DEFAULT_SKINS)])
            self.players[pid] = PogoPlayer(pid, slot_num, color, name, skin)

        # 8 x 8 = 64 neutral squares (None = unpainted stone)
        self.grid: list[list[str | None]] = [
            [None for _ in range(GRID_SIZE)] for _ in range(GRID_SIZE)
        ]

        # Pickups: purple '!' crates and directional arrows
        self.crates: list[PogoCrate] = []
        self.arrows: list[PogoArrow] = []

        self._ticks_remaining  = MATCH_DURATION_TICKS
        self._crate_max      = int(self.config.get("crate_max", CRATE_MAX))
        self._crate_spawn_lo = int(self.config.get("crate_spawn_lo", CRATE_SPAWN_LO))
        self._crate_spawn_hi = int(self.config.get("crate_spawn_hi", CRATE_SPAWN_HI))
        self._crate_spawn_cd = random.randint(self._crate_spawn_lo, self._crate_spawn_hi)
        self._arrow_spawn_cd   = random.randint(ARROW_SPAWN_LO, ARROW_SPAWN_HI)
        self._fx_events: list[dict] = []
        self._winner_display: str | None = None

        # Seed initial items so the arena immediately matches the classic look
        for _ in range(5):
            self._spawn_crate()
        self._spawn_arrow()
        self._spawn_arrow()

        self._recompute_scores()

    # ── spawn helpers ──────────────────────────────────────────────────

    def _occupied_tiles(self) -> set[tuple[int, int]]:
        occ = set()
        for c in self.crates:
            occ.add((c.col, c.row))
        for a in self.arrows:
            occ.add((a.col, a.row))
        return occ

    def _player_tiles(self) -> set[tuple[int, int]]:
        pts = set()
        for p in self.players.values():
            pts.add(_pos_to_tile(p.cx, p.cy))
        return pts

    def _pick_free_tile(self, avoid_players: bool = True) -> tuple[int, int] | None:
        crate_tiles = {(c.col, c.row) for c in self.crates}
        candidates = [
            (col, row)
            for row in range(GRID_SIZE)
            for col in range(GRID_SIZE)
            if (col, row) not in crate_tiles
        ]
        if not candidates:
            return None
        # Prefer tiles without players first, but allow spreading anywhere on the grid
        if avoid_players:
            ptiles = self._player_tiles()
            non_player = [t for t in candidates if t not in ptiles]
            if non_player:
                candidates = non_player
        return random.choice(candidates)

    def _spawn_crate(self):
        if len(self.crates) >= self._crate_max:
            return
        tile = self._pick_free_tile(avoid_players=True)
        if tile:
            self.crates.append(PogoCrate(tile[0], tile[1]))

    def _spawn_arrow(self):
        if len(self.arrows) >= ARROW_MAX:
            return
        # Prefer interior tiles so arrows make satisfying multi-tile lines
        occ = self._occupied_tiles() | self._player_tiles()
        candidates = [
            (col, row)
            for row in range(1, GRID_SIZE - 1)
            for col in range(1, GRID_SIZE - 1)
            if (col, row) not in occ
        ]
        if not candidates:
            tile = self._pick_free_tile(avoid_players=True)
        else:
            tile = random.choice(candidates)
        if tile:
            direction = random.choice(ARROW_DIRS)
            self.arrows.append(PogoArrow(tile[0], tile[1], direction))

    # ── painting & scoring ─────────────────────────────────────────────

    def _paint_tile(self, col: int, row: int, pid: str):
        if 0 <= col < GRID_SIZE and 0 <= row < GRID_SIZE:
            self.grid[row][col] = pid

    def _trigger_arrow(self, arrow: PogoArrow, pid: str):
        col, row = arrow.col, arrow.row
        painted_tiles = []
        dx, dy = 0, 0
        if arrow.direction == "left":  dx = -1
        if arrow.direction == "right": dx = 1
        if arrow.direction == "up":    dy = -1
        if arrow.direction == "down":  dy = 1

        cc, rr = col, row
        while 0 <= cc < GRID_SIZE and 0 <= rr < GRID_SIZE:
            self._paint_tile(cc, rr, pid)
            painted_tiles.append([cc, rr])
            cc += dx
            rr += dy

        self._fx_events.append({
            "type":      "arrow_wave",
            "player_id": pid,
            "color":     self.players[pid].color,
            "col":       col,
            "row":       row,
            "direction": arrow.direction,
            "tiles":     painted_tiles,
        })

    def _trigger_crate(self, crate: PogoCrate, pid: str):
        p = self.players[pid]
        # Ensure the crate tile itself counts toward this player's painted area
        self._paint_tile(crate.col, crate.row, pid)
        # Collect every tile currently painted in this player's color
        cleared_tiles = []
        for r in range(GRID_SIZE):
            for c in range(GRID_SIZE):
                if self.grid[r][c] == pid:
                    cleared_tiles.append([c, r])
                    self.grid[r][c] = None
        # Bank those painted tiles permanently into the player's score
        gained = len(cleared_tiles)
        p.crate_score += gained
        self._fx_events.append({
            "type":          "crate_burst",
            "player_id":     pid,
            "color":         p.color,
            "col":           crate.col,
            "row":           crate.row,
            "bonus":         gained,
            "cleared_tiles": cleared_tiles,
        })

    def _check_tile_interactions(self, p: PogoPlayer, col: int, row: int, force_stab: bool = False):
        # Always paint the square when landing or stabbing
        self._paint_tile(col, row, p.player_id)

        # Check purple '!' crates on this tile
        remaining_crates = []
        for c in self.crates:
            if c.col == col and c.row == row:
                self._trigger_crate(c, p.player_id)
                p.stab_timer = max(p.stab_timer, 12)
            else:
                remaining_crates.append(c)
        self.crates = remaining_crates

        # Check directional arrow pickups on this tile
        remaining_arrows = []
        for a in self.arrows:
            if a.col == col and a.row == row:
                self._trigger_arrow(a, p.player_id)
                p.stab_timer = max(p.stab_timer, 16)
            else:
                remaining_arrows.append(a)
        self.arrows = remaining_arrows

    def _recompute_scores(self):
        counts = {pid: 0 for pid in self.players}
        for row in range(GRID_SIZE):
            for col in range(GRID_SIZE):
                owner = self.grid[row][col]
                if owner in counts:
                    counts[owner] += 1
        for pid, p in self.players.items():
            p.tiles_owned = counts[pid]
            # Authentic Crash Bash Pogo Painter rule:
            # Score only banks / increases once the player stabs a '!' crate.
            p.score       = p.crate_score

    # ── tick ───────────────────────────────────────────────────────────

    def update(self, inputs: dict, dt: float = None) -> dict:
        if self._over:
            return self.get_state()

        self.tick += 1
        self._fx_events = []
        self._ticks_remaining = max(0, self._ticks_remaining - 1)

        min_x = GRID_X + 4
        max_x = GRID_X + GRID_W - PLAYER_SIZE - 4
        min_y = GRID_Y + 4
        max_y = GRID_Y + GRID_H - PLAYER_SIZE - 4

        # 1. Update each player
        phase_step = (2 * math.pi) / POGO_CYCLE_TICKS
        for pid, p in self.players.items():
            inp: InputState = inputs.get(pid) or InputState.neutral(pid)

            if p.stab_cd > 0:
                p.stab_cd -= 1
            if p.stab_timer > 0:
                p.stab_timer -= 1

            if p.stun_ticks > 0:
                p.stun_ticks -= 1
                p.pogo_z = abs(math.sin(p.pogo_phase)) * (POGO_HEIGHT * 0.45)
                p.pogo_phase += phase_step * 0.8
                p.is_stabbing = False
                continue

            dx = (1.0 if inp.right else 0.0) - (1.0 if inp.left else 0.0)
            dy = (1.0 if inp.down else 0.0)  - (1.0 if inp.up else 0.0)
            mag = math.hypot(dx, dy)
            if mag > 0:
                dx /= mag
                dy /= mag
                p.facing = "right" if dx > 0.1 else ("left" if dx < -0.1 else p.facing)
                p.x = self.clamp(p.x + dx * PLAYER_SPEED, min_x, max_x)
                p.y = self.clamp(p.y + dy * PLAYER_SPEED, min_y, max_y)

            # Manual stab / stomp with Action or Jump
            manual_stab = (inp.action or inp.jump) and p.stab_cd == 0
            if manual_stab:
                p.pogo_phase  = 0.0
                p.pogo_z      = 0.0
                p.stab_cd     = STAB_COOLDOWN_TICKS
                p.stab_timer  = 12
                p.is_stabbing = True
                col, row = _pos_to_tile(p.cx, p.cy)
                self._check_tile_interactions(p, col, row, force_stab=True)
                p.last_tile = (col, row)
            else:
                prev_sin = math.sin(p.pogo_phase)
                p.pogo_phase += phase_step
                curr_sin = math.sin(p.pogo_phase)
                p.pogo_z = abs(curr_sin) * POGO_HEIGHT
                p.is_stabbing = p.stab_timer > 0

                # Landed on a bounce (sign flip / crossed zero)
                landed = (prev_sin > 0 and curr_sin <= 0) or (prev_sin < 0 and curr_sin >= 0)
                col, row = _pos_to_tile(p.cx, p.cy)
                if landed or (col, row) != p.last_tile:
                    self._check_tile_interactions(p, col, row)
                    p.last_tile = (col, row)

        # 2. Friendly/playful bump between players (light knockback)
        pids = list(self.players.keys())
        for i in range(len(pids)):
            for j in range(i + 1, len(pids)):
                pa = self.players[pids[i]]
                pb = self.players[pids[j]]
                ddx = pb.cx - pa.cx
                ddy = pb.cy - pa.cy
                d = math.hypot(ddx, ddy)
                min_dist = PLAYER_SIZE * 0.78
                if 0 < d < min_dist:
                    nx, ny = ddx / d, ddy / d
                    push = (min_dist - d) * 0.5
                    pa.x = self.clamp(pa.x - nx * push, min_x, max_x)
                    pa.y = self.clamp(pa.y - ny * push, min_y, max_y)
                    pb.x = self.clamp(pb.x + nx * push, min_x, max_x)
                    pb.y = self.clamp(pb.y + ny * push, min_y, max_y)

                    # Stomp stun if one player actively stabbed while bumping an opponent
                    if pa.stab_timer >= 8 and pb.stun_ticks == 0 and not self._same_team(pa.player_id, pb.player_id):
                        pb.stun_ticks = PLAYER_STUN_TICKS
                        self._fx_events.append({
                            "type": "stun_stars",
                            "player_id": pb.player_id,
                            "x": round(pb.cx, 1),
                            "y": round(pb.cy, 1),
                        })
                    elif pb.stab_timer >= 8 and pa.stun_ticks == 0 and not self._same_team(pa.player_id, pb.player_id):
                        pa.stun_ticks = PLAYER_STUN_TICKS
                        self._fx_events.append({
                            "type": "stun_stars",
                            "player_id": pa.player_id,
                            "x": round(pa.cx, 1),
                            "y": round(pa.cy, 1),
                        })

        # 3. Spawn crates & arrows periodically
        self._crate_spawn_cd -= 1
        if self._crate_spawn_cd <= 0:
            self._spawn_crate()
            self._crate_spawn_cd = random.randint(self._crate_spawn_lo, self._crate_spawn_hi)
        for arrow in self.arrows:
            arrow.update_direction()
        self._arrow_spawn_cd -= 1
        if self._arrow_spawn_cd <= 0:
            self._spawn_arrow()
            self._arrow_spawn_cd = random.randint(ARROW_SPAWN_LO, ARROW_SPAWN_HI)

        # 4. Recompute exact scores from grid + crate bonuses
        self._recompute_scores()

        # 5. Timer expiration → determine winner
        if self._ticks_remaining <= 0:
            self._finish_match()

        return self.get_state()

    def _same_team(self, pid_a: str, pid_b: str) -> bool:
        if not self.team_mode:
            return False
        for members in self.teams_cfg.values():
            if pid_a in members and pid_b in members:
                return True
        return False

    def _finish_match(self):
        if self.team_mode and self.teams_cfg:
            team_totals = {}
            for tid, members in self.teams_cfg.items():
                team_totals[tid] = sum(self.players[m].score for m in members if m in self.players)
            best_score = max(team_totals.values()) if team_totals else 0
            winners = [tid for tid, sc in team_totals.items() if sc == best_score]
            if len(winners) == 1:
                wt = winners[0]
                names = [self._names.get(m, self.players[m].name) for m in self.teams_cfg[wt] if m in self.players]
                self._winner_display = f"{' & '.join(names)} WIN! ({best_score} pts)"
                self._end_game(winner=wt)
            else:
                self._winner_display = f"Draw! ({best_score} pts)"
                self._end_game(winner=None)
        else:
            best_score = max((p.score for p in self.players.values()), default=0)
            winners = [pid for pid, p in self.players.items() if p.score == best_score]
            if len(winners) == 1:
                wp = winners[0]
                name = self._names.get(wp, self.players[wp].name)
                self._winner_display = f"{name} WINS! ({best_score} pts)"
                self._end_game(winner=wp)
            else:
                self._winner_display = f"Draw! ({best_score} pts)"
                self._end_game(winner=None)

    # ── state serialisation ────────────────────────────────────────────

    def get_state(self) -> dict:
        secs_left = self._ticks_remaining / self.TICK_RATE

        teams_state = None
        if self.team_mode and self.teams_cfg:
            teams_state = {}
            for tid, members in self.teams_cfg.items():
                valid_members = [m for m in members if m in self.players]
                team_score = sum(self.players[m].score for m in valid_members)
                team_tiles = sum(self.players[m].tiles_owned for m in valid_members)
                teams_state[tid] = {
                    "team_id":     tid,
                    "color":       TEAM_COLORS.get(tid, "#888"),
                    "member_ids":  valid_members,
                    "score":       team_score,
                    "tiles_owned": team_tiles,
                }

        return {
            "game_id":        self.game_id,
            "game_type":      "pogo_painter",
            "tick":           self.tick,
            "arena_w":        self.ARENA_W,
            "arena_h":        self.ARENA_H,
            "grid_size":      GRID_SIZE,
            "grid_x":         GRID_X,
            "grid_y":         GRID_Y,
            "tile_size":      TILE_SIZE,
            "grid":           self.grid,
            "crates":         [c.to_dict() for c in self.crates],
            "arrows":         [a.to_dict() for a in self.arrows],
            "fx_events":      self._fx_events,
            "time_remaining": round(secs_left, 2),
            "duration_secs":  MATCH_DURATION_SECS,
            "timer_display":  _format_timer(secs_left),
            "players":        {pid: p.to_dict() for pid, p in self.players.items()},
            "team_mode":      self.team_mode,
            "teams":          teams_state,
            "game_over":      self._over,
            "winner":         self._winner,
            "winner_display": self._winner_display,
            "is_tie":         bool(self._over and self._winner is None),
        }

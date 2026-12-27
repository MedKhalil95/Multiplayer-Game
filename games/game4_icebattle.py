# game4_icebattle.py  –  Ice Battle / Polar Panic  (headless)
#
# Bomb-weapon Polar Panic mode:
#   • Bombs spawn rapidly right from match start; walking over one picks it up.
#   • Pressing Action/Jump throws the bomb in your facing/aim direction.
#   • Hitting an opponent with a thrown bomb:
#       - First hit: strips their polar bear mount (has_bear = False) and makes
#         them much slower than mounted players.
#       - Second hit (already bearless): eliminates them immediately!
#   • Falling off the ice rink eliminates you (with edge-teetering recovery).
#   • Weight & storm/lightning items are removed for now.
#   • 01:30 countdown timer; last player/team standing wins early, or highest
#     remaining energy/score at 00:00 (ties marked is_tie=True).

import math
import random
try:
    from base_game import BaseHeadlessGame, InputState
except ModuleNotFoundError:
    from games.base_game import BaseHeadlessGame, InputState

ARENA_CX             = 400.0
ARENA_CY             = 332.0
ICE_RADIUS           = 312.0

MATCH_DURATION_SECS  = 90
MATCH_DURATION_TICKS = MATCH_DURATION_SECS * 60

ENERGY_MAX           = 100.0
ENERGY_REGEN         = 0.65
PLAYER_SIZE          = 36

BEAR_ACCEL           = 0.48
BEAR_FRICTION        = 0.962
BEAR_MAX_SPEED       = 6.6
FOOT_ACCEL           = 0.28
FOOT_FRICTION        = 0.945
FOOT_MAX_SPEED       = 3.8

BOMB_PICKUP_SIZE     = 28
BOMB_THROW_SPEED     = 13.5
BOMB_HIT_RADIUS      = 34.0
BOMB_MAX_PICKUPS     = 2
BOMB_SPAWN_LO        = 180
BOMB_SPAWN_HI        = 300
THROW_COOLDOWN_TICKS = 16

TEETER_TICKS         = 54
TEETER_PULL_SPEED    = 4.6
FAST_FALL_SPEED      = 12.8
DASH_ACTIVE_TICKS = 14
DASH_COOLDOWN_TICKS = 36
SKIN_CHARGE_PROFILES = {
    "bandicoot": (26.0,  8.6,  8.2, 12),
    "dino":      (28.0,  9.0,  8.6, 12),
    "classic":   (30.0,  8.8,  8.4, 12),
    "doctor":    (82.0, 12.6, 12.8, 22),
    "koala":     (86.0, 13.2, 13.4, 24),
}

DEFAULT_COLORS       = ["#D93838", "#3B4FE0", "#2EA043", "#D4A926"]
DEFAULT_SKINS        = ["bandicoot", "doctor", "koala", "dino"]
TEAM_COLORS          = {"A": "#E05050", "B": "#5080E0"}


def _spawn_pos(number: int) -> tuple[float, float]:
    angles = {1: -math.pi * 0.75, 2: math.pi * 0.25, 3: math.pi * 0.75, 4: -math.pi * 0.25}
    ang = angles.get(number, 0.0)
    r = ICE_RADIUS * 0.54
    return (ARENA_CX + math.cos(ang) * r, ARENA_CY + math.sin(ang) * r)


def _format_timer(secs_left: float) -> str:
    s = max(0, int(math.ceil(secs_left)))
    return f"{s // 60:02d}:{s % 60:02d}"


class IcePlayer:
    def __init__(self, player_id: str, number: int, color: str, name: str, skin: str):
        self.player_id   = player_id
        self.number      = number
        self.color       = color
        self.name        = name
        self.skin        = skin
        self.size        = PLAYER_SIZE

        sx, sy           = _spawn_pos(number)
        self.x           = sx - self.size / 2
        self.y           = sy - self.size / 2
        self.vx          = 0.0
        self.vy          = 0.0
        self.dir_x       = 1.0 if sx < ARENA_CX else -1.0
        self.dir_y       = 0.0
        self.facing      = "right" if self.dir_x >= 0 else "left"

        self.has_bear    = True
        self.held_bomb   = False
        self.bomb_hits   = 0
        self.energy      = ENERGY_MAX
        self.eliminated  = False
        self.dash_cd     = 0
        self.dash_timer  = 0
        self.throw_cd    = 0
        self.stun_ticks  = 0
        self.teeter_left = 0
        self.teeter_fail = False

    @property
    def cx(self) -> float: return self.x + self.size / 2

    @property
    def cy(self) -> float: return self.y + self.size / 2

    @property
    def charge_profile(self) -> tuple[float, float, float, int]:
        return SKIN_CHARGE_PROFILES.get(self.skin, SKIN_CHARGE_PROFILES["bandicoot"])

    def to_dict(self) -> dict:
        cost, _, _, _ = self.charge_profile
        return {
            "player_id":   self.player_id,
            "number":      self.number,
            "name":        self.name,
            "color":       self.color,
            "skin":        self.skin,
            "x":           round(self.x, 1),
            "y":           round(self.y, 1),
            "vx":          round(self.vx, 2),
            "vy":          round(self.vy, 2),
            "size":        self.size,
            "facing":      self.facing,
            "has_bear":    self.has_bear,
            "held_bomb":   self.held_bomb,
            "bomb_hits":   self.bomb_hits,
            "energy":      round(self.energy, 1),
            "max_energy":  ENERGY_MAX,
            "charge_cost": cost,
            "score":       int(round(self.energy)) + (25 if self.has_bear else 0),
            "eliminated":  self.eliminated,
            "is_dashing":  self.dash_timer > 0,
            "dash_ready":  (self.dash_cd <= 0) and (self.energy >= (cost if self.has_bear else max(12.0, cost * 0.5))) and (self.stun_ticks == 0),
            "teetering":   self.teeter_left > 0,
            "teeter_fail": self.teeter_fail,
            "stunned":     self.stun_ticks > 0,
        }


class BombPickup:
    _ctr = 0

    def __init__(self, x: float, y: float):
        BombPickup._ctr += 1
        self.bomb_id = f"ibp_{BombPickup._ctr}"
        self.x = x
        self.y = y
        self.size = BOMB_PICKUP_SIZE

    def to_dict(self) -> dict:
        return {"bomb_id": self.bomb_id, "x": round(self.x, 1), "y": round(self.y, 1), "size": self.size}


class ThrownBomb:
    _ctr = 0

    def __init__(self, owner_id: str, x: float, y: float, vx: float, vy: float):
        ThrownBomb._ctr += 1
        self.thrown_id = f"ibt_{ThrownBomb._ctr}"
        self.owner_id  = owner_id
        self.x = x
        self.y = y
        self.vx = vx
        self.vy = vy
        self.rot = 0.0
        self.life = 90

    def to_dict(self) -> dict:
        return {
            "thrown_id": self.thrown_id,
            "owner_id":  self.owner_id,
            "x":         round(self.x, 1),
            "y":         round(self.y, 1),
            "rot":       round(self.rot, 1),
        }


class IceBattleGame(BaseHeadlessGame):
    def __init__(self, game_id: str, player_ids: list, config: dict = None):
        super().__init__(game_id, player_ids, config)

        cfg_colors = self.config.get("colors", {})
        cfg_names  = self.config.get("names", {})
        cfg_skins  = self.config.get("skins", {})
        cfg_slots  = self.config.get("slot_numbers", {})
        cfg_teams  = self.config.get("teams")

        self._names: dict[str, str] = dict(cfg_names)
        self.team_mode: bool = bool(cfg_teams and len(self.player_ids) == 4)
        self.teams_cfg: dict[str, list[str]] = cfg_teams if self.team_mode else {}

        self.players: dict[str, IcePlayer] = {}
        for idx, pid in enumerate(self.player_ids):
            slot_num = cfg_slots.get(pid, idx + 1)
            color    = cfg_colors.get(pid, DEFAULT_COLORS[(slot_num - 1) % len(DEFAULT_COLORS)])
            name     = cfg_names.get(pid, f"P{slot_num}")
            skin     = cfg_skins.get(pid, DEFAULT_SKINS[(slot_num - 1) % len(DEFAULT_SKINS)])
            self.players[pid] = IcePlayer(pid, slot_num, color, name, skin)

        self.bomb_pickups: list[BombPickup] = []
        self.thrown_bombs: list[ThrownBomb] = []
        self._bomb_cd = random.randint(BOMB_SPAWN_LO, BOMB_SPAWN_HI)

        self._fx_events: list[dict] = []
        self._ticks_remaining  = MATCH_DURATION_TICKS
        self._winner_display: str | None = None

        # Seed bombs immediately when the game starts
        self._spawn_bomb()

    def _same_team(self, pid_a: str, pid_b: str) -> bool:
        if not self.team_mode:
            return False
        for members in self.teams_cfg.values():
            if pid_a in members and pid_b in members:
                return True
        return False

    def _spawn_bomb(self):
        if len(self.bomb_pickups) >= BOMB_MAX_PICKUPS:
            return
        ang = random.uniform(0, math.tau)
        r = math.sqrt(random.random()) * (ICE_RADIUS * 0.72)
        bx = ARENA_CX + math.cos(ang) * r - BOMB_PICKUP_SIZE / 2
        by = ARENA_CY + math.sin(ang) * r - BOMB_PICKUP_SIZE / 2
        self.bomb_pickups.append(BombPickup(bx, by))

    def _eliminate_player(self, p: IcePlayer, reason: str):
        if p.eliminated:
            return
        p.eliminated = True
        p.teeter_left = 0
        p.held_bomb = False
        p.energy = 0.0
        self._fx_events.append({
            "type": "water_splash" if reason != "bomb_ko" else "bomb_ko",
            "x": round(p.cx, 1),
            "y": round(p.cy, 1),
            "color": p.color,
            "reason": reason,
        })

    def update(self, inputs: dict, dt: float = None) -> dict:
        if self._over:
            return self.get_state()

        self.tick += 1
        self._fx_events = []
        self._ticks_remaining = max(0, self._ticks_remaining - 1)

        # Rapid bomb spawning right from start
        self._bomb_cd -= 1
        if self._bomb_cd <= 0:
            self._spawn_bomb()
            self._bomb_cd = random.randint(BOMB_SPAWN_LO, BOMB_SPAWN_HI)

        # 1. Player movement, bomb pickup/throw, charge & teetering
        for pid, p in self.players.items():
            if p.eliminated:
                continue

            if p.dash_cd > 0:    p.dash_cd -= 1
            if p.dash_timer > 0: p.dash_timer -= 1
            if p.throw_cd > 0:   p.throw_cd -= 1
            if p.stun_ticks > 0: p.stun_ticks -= 1

            p.energy = min(ENERGY_MAX, p.energy + ENERGY_REGEN)

            inp: InputState = inputs.get(pid) or InputState.neutral(pid)
            dx = (1.0 if inp.right else 0.0) - (1.0 if inp.left else 0.0)
            dy = (1.0 if inp.down else 0.0)  - (1.0 if inp.up else 0.0)
            mag = math.hypot(dx, dy)
            if mag > 0:
                dx /= mag
                dy /= mag
                p.dir_x = dx
                p.dir_y = dy
                p.facing = "right" if dx > 0.1 else ("left" if dx < -0.1 else p.facing)

            if p.teeter_left > 0:
                p.teeter_left -= 1
                to_center_x = ARENA_CX - p.cx
                to_center_y = ARENA_CY - p.cy
                dist_c = math.hypot(to_center_x, to_center_y) or 1.0
                nx_in, ny_in = to_center_x / dist_c, to_center_y / dist_c
                holding_inward = (dx * nx_in + dy * ny_in) > 0.25
                if (not p.teeter_fail) and p.stun_ticks == 0 and (inp.action or inp.jump) and holding_inward:
                    p.x += nx_in * (TEETER_PULL_SPEED * 2.1)
                    p.y += ny_in * (TEETER_PULL_SPEED * 2.1)
                    p.vx = nx_in * TEETER_PULL_SPEED
                    p.vy = ny_in * TEETER_PULL_SPEED
                    self._fx_events.append({"type": "rescue_hop", "x": round(p.cx, 1), "y": round(p.cy, 1)})
                    if math.hypot(p.cx - ARENA_CX, p.cy - ARENA_CY) <= ICE_RADIUS - 14:
                        p.teeter_left = 0
                        p.teeter_fail = False
                elif p.teeter_left <= 0:
                    self._eliminate_player(p, "ringout")
                continue

            # Pick up nearby bomb if not already holding one
            if not p.held_bomb:
                kept = []
                picked = False
                for bp in self.bomb_pickups:
                    bcx = bp.x + bp.size / 2
                    bcy = bp.y + bp.size / 2
                    if not picked and math.hypot(p.cx - bcx, p.cy - bcy) < (p.size * 0.65 + bp.size * 0.5):
                        p.held_bomb = True
                        picked = True
                        self._fx_events.append({"type": "bomb_pickup", "x": round(p.cx, 1), "y": round(p.cy, 1)})
                    else:
                        kept.append(bp)
                self.bomb_pickups = kept

            # Action throws held bomb; otherwise charges/rams if mounted & ready
            if inp.action and p.held_bomb and p.throw_cd == 0 and p.stun_ticks == 0:
                p.held_bomb = False
                p.throw_cd = THROW_COOLDOWN_TICKS
                tb = ThrownBomb(
                    p.player_id,
                    p.cx + p.dir_x * 18,
                    p.cy + p.dir_y * 18,
                    p.dir_x * BOMB_THROW_SPEED,
                    p.dir_y * BOMB_THROW_SPEED,
                )
                self.thrown_bombs.append(tb)
                self._fx_events.append({"type": "bomb_throw", "x": round(p.cx, 1), "y": round(p.cy, 1)})
            else:
                cost, impulse, _, _ = p.charge_profile
                if p.has_bear:
                    hit_cost = cost
                    hit_impulse = impulse
                else:
                    # Bearless hit-dash: lower energy cost, half the impulse/speed boost of bear riders
                    hit_cost = max(12.0, cost * 0.5)
                    hit_impulse = impulse * 0.5
                if (inp.action or inp.jump) and p.dash_cd == 0 and p.stun_ticks == 0 and p.energy >= hit_cost:
                    p.energy -= hit_cost
                    p.vx += p.dir_x * hit_impulse
                    p.vy += p.dir_y * hit_impulse
                    p.dash_timer = DASH_ACTIVE_TICKS
                    p.dash_cd = DASH_COOLDOWN_TICKS
                    self._fx_events.append({
                        "type": "dash_puff" if p.has_bear else "foot_hit_dash",
                        "x": round(p.cx, 1),
                        "y": round(p.cy, 1),
                    })

            accel = BEAR_ACCEL if p.has_bear else FOOT_ACCEL
            fric = BEAR_FRICTION if p.has_bear else FOOT_FRICTION
            max_spd = BEAR_MAX_SPEED if p.has_bear else FOOT_MAX_SPEED

            if mag > 0 and p.stun_ticks == 0:
                p.vx += dx * accel
                p.vy += dy * accel

            spd = math.hypot(p.vx, p.vy)
            cap = max_spd * (2.0 if p.dash_timer > 0 else 1.35)
            if spd > cap:
                p.vx = p.vx / spd * cap
                p.vy = p.vy / spd * cap

            p.x += p.vx
            p.y += p.vy
            p.vx *= fric
            p.vy *= fric

        # 2. Thrown bombs physics & hits
        active_bombs = []
        for tb in self.thrown_bombs:
            tb.x += tb.vx
            tb.y += tb.vy
            tb.rot = (tb.rot + 16.0) % 360.0
            tb.life -= 1
            if tb.life <= 0:
                continue

            hit_player = None
            for pid, p in self.players.items():
                if p.eliminated or pid == tb.owner_id:
                    continue
                if self._same_team(tb.owner_id, pid):
                    continue
                if math.hypot(p.cx - tb.x, p.cy - tb.y) <= BOMB_HIT_RADIUS:
                    hit_player = p
                    break

            if hit_player:
                hit_player.bomb_hits += 1
                self._fx_events.append({
                    "type": "bomb_blast",
                    "x": round(hit_player.cx, 1),
                    "y": round(hit_player.cy, 1),
                    "color": hit_player.color,
                })
                if hit_player.has_bear:
                    # First hit: lose polar bear mount & become much slower!
                    hit_player.has_bear = False
                    hit_player.held_bomb = False
                    hit_player.stun_ticks = 22
                    hit_player.vx *= 0.25
                    hit_player.vy *= 0.25
                else:
                    # Second hit (already bearless): die immediately!
                    self._eliminate_player(hit_player, "bomb_ko")
            else:
                active_bombs.append(tb)
        self.thrown_bombs = active_bombs

        # 3. Collisions between players
        alive_pids = [pid for pid, p in self.players.items() if not p.eliminated]
        for i in range(len(alive_pids)):
            for j in range(i + 1, len(alive_pids)):
                pa = self.players[alive_pids[i]]
                pb = self.players[alive_pids[j]]
                ddx = pb.cx - pa.cx
                ddy = pb.cy - pa.cy
                d = math.hypot(ddx, ddy)
                min_dist = PLAYER_SIZE * 0.92
                if 0 < d < min_dist:
                    nx, ny = ddx / d, ddy / d
                    overlap = (min_dist - d) * 0.52
                    pa.x -= nx * overlap
                    pa.y -= ny * overlap
                    pb.x += nx * overlap
                    pb.y += ny * overlap
                    same = self._same_team(pa.player_id, pb.player_id)
                    _, _, kb_a, stun_a = pa.charge_profile
                    _, _, kb_b, stun_b = pb.charge_profile
                    base_ab = (kb_a * (1.0 if pa.has_bear else 0.5)) if pa.dash_timer > 0 else (3.6 if pa.has_bear else 2.0)
                    base_ba = (kb_b * (1.0 if pb.has_bear else 0.5)) if pb.dash_timer > 0 else (3.6 if pb.has_bear else 2.0)
                    push_ab = base_ab if not same else 1.6
                    push_ba = base_ba if not same else 1.6
                    pb.vx += nx * push_ab; pb.vy += ny * push_ab
                    pa.vx -= nx * push_ba; pa.vy -= ny * push_ba
                    if pa.dash_timer > 0 and pb.dash_timer == 0 and not same:
                        pb.stun_ticks = stun_a
                    elif pb.dash_timer > 0 and pa.dash_timer == 0 and not same:
                        pa.stun_ticks = stun_b

        # 4. Edge teetering / ring-out elimination
        for p in self.players.values():
            if p.eliminated:
                continue
            d_center = math.hypot(p.cx - ARENA_CX, p.cy - ARENA_CY)
            spd = math.hypot(p.vx, p.vy)
            if d_center > ICE_RADIUS + 4 and p.teeter_left == 0:
                if spd >= FAST_FALL_SPEED or p.stun_ticks > 0:
                    self._eliminate_player(p, "fast_fall")
                else:
                    p.teeter_left = TEETER_TICKS
                    p.teeter_fail = False

        # 5. Early last-standing win check
        if self.team_mode and self.teams_cfg:
            alive_teams = [
                tid for tid, members in self.teams_cfg.items()
                if any(m in self.players and not self.players[m].eliminated for m in members)
            ]
            if len(alive_teams) <= 1:
                if alive_teams:
                    wt = alive_teams[0]
                    names = [self._names.get(m, self.players[m].name) for m in self.teams_cfg[wt] if m in self.players]
                    self._winner_display = f"{' & '.join(names)} WIN!"
                    self._end_game(winner=wt)
                else:
                    self._winner_display = "Draw!"
                    self._end_game(winner=None)
        else:
            alive_now = [p for p in self.players.values() if not p.eliminated]
            if len(alive_now) <= 1:
                if alive_now:
                    wp = alive_now[0].player_id
                    name = self._names.get(wp, self.players[wp].name)
                    self._winner_display = f"{name} WINS!"
                    self._end_game(winner=wp)
                else:
                    self._winner_display = "Draw!"
                    self._end_game(winner=None)

        # 6. Timeout at 00:00 → highest score/energy (ties = Draw / Tie voice)
        if not self._over and self._ticks_remaining <= 0:
            self._finish_timeout()

        return self.get_state()

    def _finish_timeout(self):
        if self.team_mode and self.teams_cfg:
            team_scores = {
                tid: sum(
                    self.players[m].energy + (25 if self.players[m].has_bear else 0)
                    for m in members if m in self.players and not self.players[m].eliminated
                )
                for tid, members in self.teams_cfg.items()
            }
            best = max(team_scores.values(), default=0.0)
            winners = [tid for tid, sc in team_scores.items() if sc == best]
            if len(winners) == 1:
                wt = winners[0]
                names = [self._names.get(m, self.players[m].name) for m in self.teams_cfg[wt] if m in self.players]
                self._winner_display = f"{' & '.join(names)} WIN! ({int(round(best))} pts)"
                self._end_game(winner=wt)
            else:
                self._winner_display = f"Draw! ({int(round(best))} pts)"
                self._end_game(winner=None)
        else:
            alive_now = [p for p in self.players.values() if not p.eliminated]
            if alive_now:
                scores = {p.player_id: p.energy + (25 if p.has_bear else 0) for p in alive_now}
                best = max(scores.values(), default=0.0)
                winners = [pid for pid, sc in scores.items() if sc == best]
                if len(winners) == 1:
                    wp = winners[0]
                    name = self._names.get(wp, self.players[wp].name)
                    self._winner_display = f"{name} WINS! ({int(round(best))} pts)"
                    self._end_game(winner=wp)
                else:
                    self._winner_display = f"Draw! ({int(round(best))} pts)"
                    self._end_game(winner=None)
            else:
                self._winner_display = "Draw!"
                self._end_game(winner=None)

    def get_state(self) -> dict:
        secs_left = self._ticks_remaining / self.TICK_RATE

        teams_state = None
        if self.team_mode and self.teams_cfg:
            teams_state = {}
            for tid, members in self.teams_cfg.items():
                valid_members = [m for m in members if m in self.players]
                team_score = sum(
                    self.players[m].energy + (25 if self.players[m].has_bear else 0)
                    for m in valid_members if not self.players[m].eliminated
                )
                teams_state[tid] = {
                    "team_id":    tid,
                    "color":      TEAM_COLORS.get(tid, "#888"),
                    "member_ids": valid_members,
                    "score":      int(round(team_score)),
                }

        return {
            "game_id":        self.game_id,
            "game_type":      "ice_battle",
            "tick":           self.tick,
            "arena_w":        self.ARENA_W,
            "arena_h":        self.ARENA_H,
            "arena_cx":       ARENA_CX,
            "arena_cy":       ARENA_CY,
            "ice_radius":     ICE_RADIUS,
            "bomb_pickups":   [b.to_dict() for b in self.bomb_pickups],
            "thrown_bombs":   [t.to_dict() for t in self.thrown_bombs],
            "charge_meter":   {pid: round(p.energy, 1) for pid, p in self.players.items()},
            "falling_pids":   [pid for pid, p in self.players.items() if (not p.eliminated and p.teeter_left > 0)],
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

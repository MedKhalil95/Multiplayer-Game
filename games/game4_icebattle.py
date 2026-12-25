# game4_icebattle.py  –  Ice Battle / Polar Panic  (headless)
#
# Crash Bash 'Polar Panic' (Polar Push) ice-floe elimination game:
#   • 2–4 players (Free-for-All or 2v2 Teams) riding polar bears on a circular
#     slippery ice platform surrounded by freezing ocean water.
#   • Energy bar (0..100) replaces HP: charging/ramming consumes energy and
#     regenerates over time.
#   • Character charge differences:
#       - Agile/light skins ("bandicoot", "dino", "classic"): smaller,
#         lower-cost pushes (~26-30 energy, quick recovery).
#       - Heavy skins ("doctor", "koala"): larger, heavier pushes (~82-86 energy,
#         longer recovery).
#   • Falling off the arena ELIMINATES you (no respawn; last player/team
#     standing wins).
#   • Teetering/adhering on the edge: mash Action/Jump while holding toward
#     the ice to pull back; fails if launched too fast or stunned by lightning.
#   • Falling bombs/irons from above are removed; keeps Cursed Weight &
#     Lightning beam special items.
#   • Match timer = 1:30 (90s / 5400 ticks). At 00:00 if multiple players/teams
#     remain, highest energy wins.

import math
import random
from base_game import BaseHeadlessGame, InputState

ARENA_CX             = 400.0
ARENA_CY             = 332.0
ICE_RADIUS           = 312.0

MATCH_DURATION_SECS  = 90
MATCH_DURATION_TICKS = MATCH_DURATION_SECS * 60

ENERGY_MAX           = 100.0
ENERGY_REGEN         = 0.55
PLAYER_SIZE          = 36
ICE_ACCEL            = 0.44
ICE_FRICTION         = 0.962
MAX_SPEED            = 6.4

DASH_COOLDOWN_TICKS  = 34
DASH_ACTIVE_TICKS    = 14
TEETER_TICKS         = 54
TEETER_PULL_SPEED    = 4.6
FAST_FALL_SPEED      = 12.8
LIGHTNING_STUN_TICKS = 42
WEIGHT_HOLD_TICKS    = 660
BEAM_SPAWN_TICKS     = 540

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

        self.energy      = ENERGY_MAX
        self.eliminated  = False
        self.dash_cd     = 0
        self.dash_timer  = 0
        self.stun_ticks  = 0
        self.teeter_left = 0
        self.teeter_fail = False
        self.last_hitter = None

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
            "energy":      round(self.energy, 1),
            "max_energy":  ENERGY_MAX,
            "charge_cost": cost,
            "score":       int(round(self.energy)),
            "eliminated":  self.eliminated,
            "is_dashing":  self.dash_timer > 0,
            "dash_ready":  (self.dash_cd <= 0) and (self.energy >= cost) and (self.stun_ticks == 0),
            "teetering":   self.teeter_left > 0,
            "teeter_fail": self.teeter_fail,
            "stunned":     self.stun_ticks > 0,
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

        self._fx_events: list[dict] = []
        self._ticks_remaining  = MATCH_DURATION_TICKS
        self._winner_display: str | None = None

        self.weight_holder: str | None = None
        self.weight_timer: int = 0
        self.weight_cd: int = 360

        self.beam_pickup: dict | None = None
        self.beam_cd: int = 300

    def _same_team(self, pid_a: str, pid_b: str) -> bool:
        if not self.team_mode:
            return False
        for members in self.teams_cfg.values():
            if pid_a in members and pid_b in members:
                return True
        return False

    def _eliminate_player(self, p: IcePlayer, reason: str):
        if p.eliminated:
            return
        p.eliminated = True
        p.teeter_left = 0
        p.energy = 0.0
        if self.weight_holder == p.player_id:
            self.weight_holder = None
            self.weight_cd = 240
        self._fx_events.append({
            "type": "water_splash",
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

        if self.weight_holder is None:
            self.weight_cd -= 1
            if self.weight_cd <= 0:
                alive_list = [p for p in self.players.values() if not p.eliminated]
                if alive_list:
                    holder = random.choice(alive_list)
                    self.weight_holder = holder.player_id
                    self.weight_timer = WEIGHT_HOLD_TICKS
                    self._fx_events.append({"type": "weight_curse", "x": round(holder.cx, 1), "y": round(holder.cy, 1)})
        else:
            holder = self.players.get(self.weight_holder)
            if not holder or holder.eliminated:
                self.weight_holder = None
                self.weight_cd = 300
            else:
                self.weight_timer -= 1
                if self.weight_timer <= 0:
                    self._eliminate_player(holder, "weight")
                    self.weight_holder = None
                    self.weight_cd = 360

        if self.beam_pickup is None:
            self.beam_cd -= 1
            if self.beam_cd <= 0:
                ang = random.uniform(0, math.tau)
                r = random.uniform(30, ICE_RADIUS * 0.62)
                self.beam_pickup = {
                    "x": round(ARENA_CX + math.cos(ang) * r, 1),
                    "y": round(ARENA_CY + math.sin(ang) * r, 1),
                    "ttl": 480,
                }
                self.beam_cd = BEAM_SPAWN_TICKS
        else:
            self.beam_pickup["ttl"] -= 1
            if self.beam_pickup["ttl"] <= 0:
                self.beam_pickup = None

        for pid, p in self.players.items():
            if p.eliminated:
                continue

            if p.dash_cd > 0:    p.dash_cd -= 1
            if p.dash_timer > 0: p.dash_timer -= 1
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

            if mag > 0 and p.stun_ticks == 0:
                p.vx += dx * ICE_ACCEL
                p.vy += dy * ICE_ACCEL

            if self.beam_pickup and math.hypot(p.cx - self.beam_pickup["x"], p.cy - self.beam_pickup["y"]) < 42:
                p.energy = ENERGY_MAX
                for opid, op in self.players.items():
                    if opid != pid and not op.eliminated and not self._same_team(pid, opid):
                        op.stun_ticks = LIGHTNING_STUN_TICKS
                        op.energy = max(0.0, op.energy - 18.0)
                self._fx_events.append({"type": "lightning_beam", "x": round(p.cx, 1), "y": round(p.cy, 1), "color": p.color})
                self.beam_pickup = None

            cost, impulse, _, _ = p.charge_profile
            if (inp.action or inp.jump) and p.dash_cd == 0 and p.stun_ticks == 0 and p.energy >= cost:
                p.energy -= cost
                p.vx += p.dir_x * impulse
                p.vy += p.dir_y * impulse
                p.dash_timer = DASH_ACTIVE_TICKS
                p.dash_cd = DASH_COOLDOWN_TICKS
                self._fx_events.append({"type": "dash_puff", "x": round(p.cx, 1), "y": round(p.cy, 1)})

            spd = math.hypot(p.vx, p.vy)
            cap = MAX_SPEED * 2.15 if p.dash_timer > 0 else MAX_SPEED * 1.5
            if spd > cap:
                p.vx = p.vx / spd * cap
                p.vy = p.vy / spd * cap

            p.x += p.vx
            p.y += p.vy
            p.vx *= ICE_FRICTION
            p.vy *= ICE_FRICTION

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
                    a_dash = pa.dash_timer > 0
                    b_dash = pb.dash_timer > 0

                    push_ab = (kb_a if a_dash else 3.8) if not same else 2.0
                    push_ba = (kb_b if b_dash else 3.8) if not same else 2.0

                    pb.vx += nx * push_ab
                    pb.vy += ny * push_ab
                    pa.vx -= nx * push_ba
                    pa.vy -= ny * push_ba

                    if a_dash and not b_dash and not same:
                        pb.stun_ticks = stun_a
                        pb.last_hitter = pa.player_id
                    elif b_dash and not a_dash and not same:
                        pa.stun_ticks = stun_b
                        pa.last_hitter = pb.player_id

                    if not same:
                        if self.weight_holder == pa.player_id:
                            self.weight_holder = pb.player_id
                            self._fx_events.append({"type": "weight_pass", "x": round(pb.cx, 1), "y": round(pb.cy, 1)})
                        elif self.weight_holder == pb.player_id:
                            self.weight_holder = pa.player_id
                            self._fx_events.append({"type": "weight_pass", "x": round(pa.cx, 1), "y": round(pa.cy, 1)})

                    self._fx_events.append({
                        "type": "bump_spark",
                        "x": round((pa.cx + pb.cx) * 0.5, 1),
                        "y": round((pa.cy + pb.cy) * 0.5, 1),
                    })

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
                    self._fx_events.append({"type": "falling_warn", "x": round(p.cx, 1), "y": round(p.cy, 1), "color": p.color})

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

        if not self._over and self._ticks_remaining <= 0:
            self._finish_timeout()

        return self.get_state()

    def _finish_timeout(self):
        if self.team_mode and self.teams_cfg:
            team_scores = {
                tid: sum(
                    self.players[m].energy for m in members
                    if m in self.players and not self.players[m].eliminated
                )
                for tid, members in self.teams_cfg.items()
            }
            best = max(team_scores.values(), default=0.0)
            winners = [tid for tid, sc in team_scores.items() if sc == best]
            if len(winners) == 1:
                wt = winners[0]
                names = [self._names.get(m, self.players[m].name) for m in self.teams_cfg[wt] if m in self.players]
                self._winner_display = f"{' & '.join(names)} WIN! ({int(round(best))} NRG)"
                self._end_game(winner=wt)
            else:
                self._winner_display = f"Draw! ({int(round(best))} NRG)"
                self._end_game(winner=None)
        else:
            alive_now = [p for p in self.players.values() if not p.eliminated]
            if alive_now:
                best = max(p.energy for p in alive_now)
                winners = [p for p in alive_now if p.energy == best]
                if len(winners) == 1:
                    wp = winners[0].player_id
                    name = self._names.get(wp, self.players[wp].name)
                    self._winner_display = f"{name} WINS! ({int(round(best))} NRG)"
                    self._end_game(winner=wp)
                else:
                    self._winner_display = f"Draw! ({int(round(best))} NRG)"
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
                team_energy = sum(
                    self.players[m].energy for m in valid_members
                    if not self.players[m].eliminated
                )
                teams_state[tid] = {
                    "team_id":    tid,
                    "color":      TEAM_COLORS.get(tid, "#888"),
                    "member_ids": valid_members,
                    "score":      int(round(team_energy)),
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
            "charge_meter":   {pid: round(p.energy, 1) for pid, p in self.players.items()},
            "falling_pids":   [pid for pid, p in self.players.items() if (not p.eliminated and p.teeter_left > 0)],
            "weight_holder":  self.weight_holder,
            "weight_timer":   self.weight_timer,
            "beam_pickup":    self.beam_pickup,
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

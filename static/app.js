document.getElementById("splashBtn").addEventListener("click", function(){
  var audio   = document.getElementById("introAudio");
  var introBg = document.getElementById("introBg");
  var dots    = document.getElementById("introBgDots");
  var splash  = document.getElementById("splashScreen");

  // 1. Play intro music (user-gesture context — guaranteed to work)
  audio.play().catch(function(){});

  // 2. Fade out the splash panel immediately
  splash.style.transition = "opacity .4s";
  splash.style.opacity    = "0";
  setTimeout(function(){ splash.remove(); }, 420);

  // 3. Fade IN the intro image on top of everything
  introBg.style.pointerEvents = "all";   // block clicks during intro
  requestAnimationFrame(function(){
    requestAnimationFrame(function(){
      introBg.style.opacity = "1";
      if (dots) setTimeout(function(){ dots.style.opacity = "1"; }, 200);
    });
  });

  // 4. After 3 seconds, fade the intro image OUT and reveal the mode screen
  var INTRO_MS = 3000;
  setTimeout(function(){
    introBg.style.opacity       = "0";
    introBg.style.pointerEvents = "none";
    if (dots) dots.style.opacity = "0";

    // Stop music if still playing (it may be shorter or longer than 3 s)
    if (!audio.paused) {
      audio.style && (audio.volume = audio.volume); // no-op reference
      // Gentle fade-out over .6 s to match the image transition
      var fadeSteps = 20;
      var stepTime  = 600 / fadeSteps;
      var vol       = audio.volume;
      var fadeAudio = setInterval(function(){
        vol = Math.max(0, vol - (audio.volume / fadeSteps));
        audio.volume = vol;
        if (vol <= 0) { clearInterval(fadeAudio); audio.pause(); audio.volume = 1; }
      }, stepTime);
    }

    // Show the mode screen (it already has class "active" but may be hidden behind introBg)
    // — unless the player has a saved in-progress game, in which case the
    // resume screen (set up by _showResumeScreenIfAny() at load) should win.
    if(!_resumeInfo()) showScreen("modeScreen");
  }, INTRO_MS);

  // Also hide intro bg immediately when audio ends naturally before 3 s
  audio.addEventListener("ended", function(){
    introBg.style.opacity       = "0";
    introBg.style.pointerEvents = "none";
    if (dots) dots.style.opacity = "0";
  }, { once: true });
});
const S = {
  playerId: localStorage.getItem("pid") || rndId(),
  roomId:   null, gameType: "crash_bash",
  hostId:   null,   // set when we join/create a room and on every game state
  sse: null, inputLoop: null, lastState: null, keys: {},
  pidToName: {},    // pid → display name, built from room slots
  selectedColor: null,  // chosen player color hex
  preferredSlot: null,  // slot number player wants to occupy
};
localStorage.setItem("pid", S.playerId);

function rndId(){ return Math.random().toString(36).slice(2,10); }

// ═══════════════════════════════════════════════════════════ COLOR PICKER

// ── Flexible Player Skin Registry (easy to extend with new skins) ────
const PLAYER_SKINS = [
  { id: "bandicoot", label: "🦊 Bandicoot", head: "#e87b35" },
  { id: "crash",     "label": "🌀 Crash",     head: "#f06a24" },
  { id: "coco",      "label": "💻 Coco",      head: "#f5b041" },
  { id: "dingodile", "label": "🐊 Dingodile", head: "#d97724" },
  { id: "doctor",    "label": "🧪 Doctor",    head: "#f2dc5d" },
  { id: "cortex",    "label": "🧠 Cortex",    head: "#f5d76e" },
  { id: "ngin",      "label": "💣 N. Gin",    head: "#9aa5b1" },
  { id: "tiny",      "label": "🐯 Tiny",      head: "#b85d2b" },
  { id: "koala",     "label": "🐨 Koala",     head: "#8d9296" },
  { id: "polar",     "label": "🐻‍❄️ Polar",     head: "#eef5f9" },
  { id: "dino",      "label": "🦖 Dino",      head: "#c47a44" },
  { id: "classic",   "label": "⬛ Classic",   head: "#cccccc" },
];
const BOT_NAME_SKIN_MAP = {
  "cortex": "cortex", "crash": "crash", "coco": "coco",
  "dingodile": "dingodile", "brio": "doctor", "ngin": "ngin",
  "n. gin": "ngin", "tiny": "tiny", "polar": "polar", "cong": "koala",
};
const LOCAL_DEFAULT_SKINS = ["bandicoot", "doctor", "koala", "dino"];

function getSelectedSkin(){
  return localStorage.getItem("playerSkin") || "bandicoot";
}

function initSkinPicker(containerId){
  const el = document.getElementById(containerId);
  if(!el) return;
  const current = getSelectedSkin();
  el.innerHTML = PLAYER_SKINS.map(sk =>
    `<button type="button" class="skin-chip${sk.id === current ? " sel" : ""}"
             onclick="selectSkin('${sk.id}')">${sk.label}</button>`
  ).join("");
}

function selectSkin(skinId){
  localStorage.setItem("playerSkin", skinId);
  S.selectedSkin = skinId;
  initSkinPicker("createSkinPicker");
  initSkinPicker("joinSkinPicker");
  syncRoomStyle(S.selectedColor || COLOR_PALETTE[0], skinId);
}

/**
 * Shared flexible character renderer usable across Pogo Painter, TNT Battle,
 * and Crash Bash. Add new skins by adding an entry in PLAYER_SKINS and a branch here.
 */
function drawSkinCharacter(skinId, color, cx, bodyY, scale, opts){
  opts = opts || {};
  const t = opts.tick || 0;
  const flip = opts.facing === "left" ? -1 : 1;
  const stunned = !!opts.stunned;
  const isStabbing = !!opts.isStabbing;
  const showSpring = !!opts.showSpring;

  ctx.save();
  ctx.translate(cx, bodyY);
  if(stunned) ctx.rotate(Math.sin(t * 0.5) * 0.22);
  ctx.scale(flip * scale, scale);

  if(showSpring){
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, 18); ctx.stroke();
    ctx.strokeStyle = isStabbing ? "#fff275" : "#dce2e6";
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, 18); ctx.stroke();
  }

  // Torso tinted with player's color
  ctx.fillStyle = color || "#D93838";
  ctx.strokeStyle = "#1b1414";
  ctx.lineWidth = 2.2;
  rr(-11, -10, 22, 20, 7);
  ctx.fill();
  ctx.stroke();

  const meta = PLAYER_SKINS.find(s => s.id === skinId) || PLAYER_SKINS[0];
  // Head
  ctx.fillStyle = skinId === "classic" ? (color || "#ccc") : meta.head;
  ctx.beginPath();
  ctx.arc(0, -16, 11.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if(skinId === "bandicoot"){
    ctx.fillStyle = "#e87b35";
    ctx.beginPath();
    ctx.moveTo(-7, -25); ctx.lineTo(-10, -34); ctx.lineTo(-1, -27);
    ctx.moveTo(2, -26);  ctx.lineTo(8, -35);   ctx.lineTo(9, -24);
    ctx.fill(); ctx.stroke();
  } else if(skinId === "doctor"){
    ctx.fillStyle = "#f2dc5d";
    ctx.fillRect(-9, -31, 18, 12);
    ctx.strokeRect(-9, -31, 18, 12);
    ctx.fillStyle = "#1b1414";
    ctx.font = "900 9px Arial Black, sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("N", 0, -25);
  } else if(skinId === "koala"){
    ctx.fillStyle = "#7b8085";
    ctx.beginPath();
    ctx.arc(-10, -24, 5, 0, Math.PI * 2);
    ctx.arc(10, -24, 5, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  } else if(skinId === "dingodile"){
    ctx.fillStyle = "#c9661e";
    ctx.beginPath();
    ctx.moveTo(6, -19); ctx.lineTo(18, -15); ctx.lineTo(6, -11);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#f2c14e";
    ctx.beginPath(); ctx.arc(-6, -24, 3.5, 0, Math.PI * 2); ctx.fill();
  } else if(skinId === "crash"){
    ctx.fillStyle = "#ff7b1c";
    for(let i = -2; i <= 2; i++){
      ctx.beginPath();
      ctx.moveTo(i * 4 - 2.5, -24);
      ctx.lineTo(i * 4, -36 - (2 - Math.abs(i)) * 2);
      ctx.lineTo(i * 4 + 2.5, -24);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  } else if(skinId === "coco"){
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath(); ctx.arc(0, -25, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else if(skinId === "cortex"){
    ctx.fillStyle = "#f5d76e";
    ctx.beginPath(); ctx.roundRect(-12, -34, 24, 15, 5); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#d93838";
    ctx.beginPath(); ctx.arc(0, -27, 2.5, 0, Math.PI * 2); ctx.fill();
  } else if(skinId === "ngin"){
    ctx.fillStyle = "#52606d";
    ctx.beginPath(); ctx.arc(10, -22, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#ef4444";
    ctx.beginPath(); ctx.arc(11, -22, 1.8, 0, Math.PI * 2); ctx.fill();
  } else if(skinId === "tiny"){
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(-10, -26, 4, 9); ctx.fillRect(6, -26, 4, 9);
  } else if(skinId === "polar"){
    ctx.fillStyle = "#eef5f9";
    ctx.beginPath(); ctx.arc(-9, -25, 4.5, 0, Math.PI * 2); ctx.arc(9, -25, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  } else if(skinId === "dino"){
    ctx.fillStyle = "#e5a38d";
    ctx.beginPath();
    ctx.ellipse(9, -14, 7, 5, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }

  // Eyes
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(4, -17, 3.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#111";
  ctx.beginPath(); ctx.arc(5.2, -17, 1.5, 0, Math.PI * 2); ctx.fill();

  if(isStabbing){
    ctx.strokeStyle = "rgba(255,245,120,0.85)";
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(0, 18, 18, 8, 0, 0, Math.PI * 2); ctx.stroke();
  }

  if(stunned){
    for(let i = 0; i < 3; i++){
      const a = t * 0.16 + i * (Math.PI * 2 / 3);
      _ppDrawStar(Math.cos(a) * 16, -30 + Math.sin(a) * 5, 5, a, "#ffffff");
    }
  }
  ctx.restore();
}

const COLOR_PALETTE = [
  "#DC5050","#5050DC","#50C864","#DCDC50",
  "#DC50DC","#50DCDC","#FF8C00","#A0A0FF",
];

function initColorPicker(containerId, storageKey){
  const saved = localStorage.getItem(storageKey) || COLOR_PALETTE[0];
  if(!S.selectedColor) S.selectedColor = saved;
  _renderSwatches(containerId, saved);
}

// ═══════════════════════════════════════════════════════════ PERSONAL KIT SYSTEM
// Like PES/FIFA: you always see yourself in YOUR chosen kit.
// Opponents keep their server-assigned color unless it visually clashes with yours,
// in which case they get a unique contrast color on YOUR screen only.
// This is purely local — other players see their own remapped view.

// Distinct "away kit" colors used only for opponents when their color clashes with you.
// These are kept visually distinct from the main palette for clarity.
const OPPONENT_CONTRAST_COLORS = [
  "#FF6B35",  // vivid orange
  "#00D4AA",  // teal-mint
  "#FF3FA4",  // hot pink
  "#B8FF3F",  // lime green
  "#9B59B6",  // purple
  "#1ABC9C",  // emerald
];

/**
 * Returns a display-color map  { pid -> hexColor }  for the local viewer.
 *
 * Rules:
 *  1. Local player always gets S.selectedColor (their chosen kit).
 *  2. Every other player keeps their server color…
 *  3. …unless it's too close to the local player's color, in which case
 *     they're assigned a unique contrast color from OPPONENT_CONTRAST_COLORS.
 *  4. No two opponents share the same contrast color on this screen.
 */
function resolveDisplayColors(players) {
  const myId   = S.playerId;
  const myKit  = S.selectedColor || COLOR_PALETTE[0];

  const displayMap = {};
  const usedContrast = new Set();

  // Pass 1: assign local player their kit
  for (const [pid] of Object.entries(players)) {
    if (pid === myId) {
      displayMap[pid] = myKit;
    }
  }

  // Pass 2: assign opponents
  let contrastIdx = 0;
  for (const [pid, p] of Object.entries(players)) {
    if (pid === myId) continue;

    const serverColor = p.color;
    const clashes = _colorsClash(serverColor, myKit);

    if (!clashes) {
      displayMap[pid] = serverColor;
    } else {
      // Pick next unused contrast color
      let picked = null;
      while (contrastIdx < OPPONENT_CONTRAST_COLORS.length) {
        const candidate = OPPONENT_CONTRAST_COLORS[contrastIdx++];
        if (!usedContrast.has(candidate)) {
          picked = candidate;
          usedContrast.add(candidate);
          break;
        }
      }
      // Fallback: cycle through contrast palette if we ran out
      if (!picked) picked = OPPONENT_CONTRAST_COLORS[(contrastIdx - 1) % OPPONENT_CONTRAST_COLORS.length];
      displayMap[pid] = picked;
    }
  }

  return displayMap;
}

/**
 * Returns true when two hex colors are visually too similar to tell apart
 * on the game canvas (Euclidean distance in RGB space, threshold ~80/255).
 */
function _colorsClash(hexA, hexB) {
  if (!hexA || !hexB) return false;
  const [r1,g1,b1] = _hexToRgb(hexA);
  const [r2,g2,b2] = _hexToRgb(hexB);
  const dist = Math.sqrt((r1-r2)**2 + (g1-g2)**2 + (b1-b2)**2);
  return dist < 80;
}

function _hexToRgb(hex) {
  const n = parseInt(hex.replace("#",""), 16);
  return [(n>>16)&255, (n>>8)&255, n&255];
}

/**
 * Deep-clone the state, replacing each player's color with the
 * local viewer's resolved display color.  Does NOT mutate the original.
 */
function applyPersonalKit(state) {
  if (!state || !state.players) return state;
  const colorMap = resolveDisplayColors(state.players);
  // Shallow-clone state, deep-clone just the players map
  const patched = Object.assign({}, state, { players: {} });
  for (const [pid, p] of Object.entries(state.players)) {
    patched.players[pid] = Object.assign({}, p, {
      color: colorMap[pid] || p.color,
    });
  }
  // Also patch goals in crash_bash so your goal matches your kit
  if (state.goals) {
    patched.goals = {};
    for (const [pid, g] of Object.entries(state.goals)) {
      patched.goals[pid] = Object.assign({}, g, {
        color: colorMap[pid] || g.color,
      });
    }
  }
  return patched;
}

function _renderSwatches(containerId, selected){
  const container = document.getElementById(containerId);
  if(!container) return;
  container.innerHTML = COLOR_PALETTE.map(c => `
    <div class="color-swatch${c===selected?' selected':''}"
         style="background:${c}"
         title="${c}"
         onclick="pickColor('${c}','${containerId}')"></div>
  `).join("");
}

function pickColor(hex, containerId){
  S.selectedColor = hex;
  _renderSwatches("createColorSwatches", hex);
  _renderSwatches("joinColorSwatches",   hex);
  localStorage.setItem("playerColor", hex);
  syncRoomStyle(hex, S.selectedSkin || getSelectedSkin());
}

async function syncRoomStyle(color, skin){
  if(!S.roomId || !S.playerId) return;
  try{
    await fetch(`/api/rooms/${S.roomId}/style`,{
      method:"POST",
      headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
      body: JSON.stringify({player_id: S.playerId, player_color: color, player_skin: skin}),
    });
  }catch(_){}
}


// ═══════════════════════════════════════════════════════════ SLOT CONFIG
// slotTypes[i] = "human" | "bot" | "empty"  for i = 0..3
let slotTypes = ["human","bot","bot","bot"];   // default: 1 human + 3 bots

function initSlots(){
  slotTypes = ["human","bot","bot","empty"];  // default: 3-player game
  renderSlots(); updateSlotSummary();
  _syncPickerBtn(3);
}

function setPlayerCount(n){
  // Slot 0 is always human (the host). Remaining n-1 slots default to bots.
  // Any slots beyond n are set to empty.
  slotTypes = slotTypes.map((t,i) => {
    if(i === 0) return "human";         // host always human
    if(i < n)   return "bot";           // fill up to n with bots
    return "empty";                     // rest unused
  });
  renderSlots(); updateSlotSummary(); _syncPickerBtn(n);
  _updateTeamModeVisibility();
}

function _updateTeamModeVisibility(){
  const active = slotTypes.filter(t=>t!=="empty").length;
  const sec    = document.getElementById("teamModeSection");
  const prev   = document.getElementById("teamPreview");
  const chk    = document.getElementById("teamModeCheck");
  if(sec) sec.style.display = (active === 4) ? "" : "none";
  // Hide preview if we switched away from 4-player
  if(active !== 4 && chk) chk.checked = false;
  if(prev) prev.style.display = (chk && chk.checked) ? "" : "none";
}

function _syncPickerBtn(n){
  document.querySelectorAll(".pcp-btn").forEach(b=>{
    b.classList.toggle("active", parseInt(b.dataset.n)===n);
  });
}

function renderSlots(){
  const grid = document.getElementById("slotGrid");
  grid.innerHTML = "";
  slotTypes.forEach((type, i) => {
    const cell = document.createElement("div");
    cell.className = `slot-cell ${type}`;
    cell.innerHTML = `
      <div class="slot-icon">${type==="human"?"👤":type==="bot"?"🤖":"➕"}</div>
      <div class="slot-label">${type==="human"?"Human":type==="bot"?"Bot":"Empty"}</div>`;
    cell.addEventListener("click", () => cycleSlot(i));
    grid.appendChild(cell);
  });
}

function cycleSlot(i){
  // slot 0 is always the host (human) – can't change it
  if(i === 0) return;
  const order = ["empty","human","bot"];
  const cur   = slotTypes[i];
  slotTypes[i] = order[(order.indexOf(cur)+1) % order.length];
  renderSlots(); updateSlotSummary();
  // Sync the count picker to whichever button matches current active slots
  const active = slotTypes.filter(t=>t!=="empty").length;
  if(active >= 2 && active <= 4) _syncPickerBtn(active);
  else document.querySelectorAll(".pcp-btn").forEach(b=>b.classList.remove("active"));
  _updateTeamModeVisibility();
}

function updateSlotSummary(){
  const humans = slotTypes.filter(t=>t==="human").length;
  const bots   = slotTypes.filter(t=>t==="bot").length;
  const total  = humans + bots;
  document.getElementById("slotSummary").textContent =
    `${total} player game · ${humans} human${humans>1?"s":""} · ${bots} bot${bots!==1?"s":""}`;
}

// ═══════════════════════════════════════════════════════════ NAVIGATION
function showScreen(id){
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

function selectGame(type, el){
  S.gameType = type;
  document.querySelectorAll(".game-card").forEach(c=>c.classList.remove("sel"));
  el.classList.add("sel");
}

function switchTab(tab, btn){
  document.querySelectorAll(".tab").forEach(t=>t.classList.remove("active"));
  btn.classList.add("active");
  document.getElementById("createPanel").style.display = tab==="create"?"":"none";
  document.getElementById("joinPanel").style.display   = tab==="join"  ?"":"none";
  if(tab==="join") loadRooms();
}

// ═══════════════════════════════════════════════════════════ KEY CONFIG
const DEFAULT_KEYS = {up:"ArrowUp",down:"ArrowDown",left:"ArrowLeft",right:"ArrowRight",action:" "};
let keyBindings = JSON.parse(localStorage.getItem("kb")||"null") || {...DEFAULT_KEYS};
let listeningKey = null;

function openKeyScreen(){ showKeyConfig(); showScreen("keyScreen"); }

function showKeyConfig(){
  const c = document.getElementById("keyConfigRows");
  const labels = {up:"Up",down:"Down",left:"Left",right:"Right",action:"Action / Throw"};
  c.innerHTML = "";
  for(const [k,label] of Object.entries(labels)){
    const row = document.createElement("div");
    row.className = "key-row";
    row.innerHTML = `<label>${label}</label>
      <span class="key-badge" id="kb_${k}" onclick="listenKey('${k}')">${fmtKey(keyBindings[k])}</span>`;
    c.appendChild(row);
  }
}

function fmtKey(k){ return k===" "?"Space":k.replace("Arrow","").replace("Key","")||k; }

function listenKey(action){
  listeningKey = action;
  const b = document.getElementById(`kb_${action}`);
  b.textContent = "…"; b.classList.add("listening");
}

function resetKeys(){
  keyBindings = {...DEFAULT_KEYS};
  localStorage.setItem("kb", JSON.stringify(keyBindings));
  showKeyConfig();
}

document.addEventListener("keydown", e=>{
  if(listeningKey){
    keyBindings[listeningKey] = e.key;
    localStorage.setItem("kb", JSON.stringify(keyBindings));
    listeningKey = null; showKeyConfig(); e.preventDefault(); return;
  }
  S.keys[e.key] = true;
}, true);
document.addEventListener("keyup", e=>{ S.keys[e.key] = false; }, true);

// ═══════════════════════════════════════════════════════════ CREATE
async function createGame(){
  _cdVoice.unlock();
  const name  = document.getElementById("createName").value.trim()||"Player";
  const btn   = document.getElementById("createBtn");
  btn.disabled = true; btn.textContent = "Creating…";
  document.getElementById("createError").textContent = "";

  const humans     = slotTypes.filter(t=>t==="human").length;
  const bots       = slotTypes.filter(t=>t==="bot").length;
  const total      = humans + bots;
  const teamMode   = total === 4 && !!(document.getElementById("teamModeCheck")?.checked);

  const body = {
    game_type:      S.gameType,
    player_name:    name,
    player_color:   S.selectedColor || COLOR_PALETTE[0],
    player_skin:    S.selectedSkin  || getSelectedSkin(),
    total_slots:    total,
    bot_slots:      bots,
    bot_difficulty: document.getElementById("botDiff").value,
    team_mode:      teamMode,
    player_id:      S.playerId,
  };

  try{
    const res  = await fetch("/api/rooms/create",{
      method:"POST",
      headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if(!res.ok) throw new Error(data.detail||data.error||"Server error");

    S.roomId  = data.room_id;
    S.hostId  = data.player_id;   // creator is always host
    S.pidToName[S.playerId] = name;
    localStorage.setItem("playerName", name);
    if(data.slots) data.slots.forEach(sl => { if(sl.pid && sl.name) S.pidToName[sl.pid] = sl.name; });

    // If game didn't start immediately (multi-human room), let host pick slot
    if(data.status !== "playing" && data.slots){
      const allSlots = data.slots.filter(s => !s.is_bot || s.displaceable);
      if(allSlots.length > 1){
        const TEAM_COLORS = {A:"🔴",B:"🔵"};
        const labels = allSlots.map(s => {
          const teamIcon = s.team ? ` ${TEAM_COLORS[s.team]||""} Team ${s.team}` : "";
          const youTag   = s.filled && s.pid === S.playerId ? " ← you (default)" : "";
          const botTag   = s.is_bot ? " (replaces bot)" : "";
          return `Slot ${s.slot}${teamIcon}${youTag}${botTag}`;
        });
        // Show picker — host can confirm default slot 1 or pick another
        const choice = await showSlotPicker(labels, allSlots.map(s=>s.slot),
                        "Choose your starting position", "You're currently in Slot 1 by default.");
        if(choice !== null && choice !== 1){
          // Call pick_slot to move the host before anyone else joins
          await fetch(`/api/rooms/${data.room_id}/pick_slot`,{
            method:"POST",
            headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
            body: JSON.stringify({slot: choice, player_id: S.playerId}),
          });
        }
      }
    }
    enterRoom(data.room_id, data.status==="playing");

  }catch(e){
    document.getElementById("createError").textContent = e.message;
  }finally{
    btn.disabled = false; btn.textContent = "Create & Play";
  }
}

// ═══════════════════════════════════════════════════════════ JOIN
async function loadRooms(){
  const list = document.getElementById("roomList");
  list.innerHTML = '<p class="notice">Loading…</p>';
  try{
    const data = await fetch("/api/rooms").then(r=>r.json());
    if(!data.rooms.length){
      list.innerHTML = '<p class="notice">No open rooms. Create one!</p>'; return;
    }
    list.innerHTML = data.rooms.map(r=>`
      <div class="room-item">
        <div>
          <h4>${r.game_name}</h4>
          <p>Host: ${r.host_name} · ${r.human_count}/${r.human_slots} humans
             · ${r.bot_slots} bot${r.bot_slots!==1?"s":""}
             · ${r.created_ago}s ago</p>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="badge open">Open</span>
          <button class="btn btn-primary" style="padding:5px 13px;font-size:.78rem"
                  onclick="joinRoom('${r.room_id}')">Join</button>
        </div>
      </div>`).join("");
  }catch(e){ list.innerHTML = '<p class="notice">Could not load rooms.</p>'; }
}

async function joinByCode(){
  _cdVoice.unlock();
  const code = document.getElementById("joinCode").value.trim().toLowerCase();
  const name = document.getElementById("joinName").value.trim()||"Player";
  if(!code){ document.getElementById("joinError").textContent="Enter a room code"; return; }
  await joinRoom(code, name);
}

async function joinRoom(roomId, nameOverride){
  const name = nameOverride || document.getElementById("joinName").value.trim()||"Player";
  document.getElementById("joinError").textContent = "";

  // Fetch room details to show available slots before joining
  let roomInfo = null;
  try{ roomInfo = await fetch(`/api/rooms/${roomId}`).then(r=>r.json()); }catch{}

  // If there are multiple free human slots and team mode, let player pick
  if(roomInfo && roomInfo.slots){
    // Available slots = empty human slots + bot-default slots the human can displace
    const availableSlots = roomInfo.slots.filter(s =>
      (!s.is_bot && !s.filled) || (s.is_bot && s.displaceable)
    );
    if(availableSlots.length > 1){
      const TEAM_COLORS = {A:"🔴",B:"🔵"};
      const labels = availableSlots.map(s => {
        const teamIcon = s.team ? ` ${TEAM_COLORS[s.team]||""} Team ${s.team}` : "";
        const botNote  = s.is_bot ? " (replaces bot)" : "";
        return `Slot ${s.slot}${teamIcon}${botNote}`;
      });
      const choice = await showSlotPicker(labels, availableSlots.map(s=>s.slot));
      if(choice !== null) S.preferredSlot = choice;
    } else if(availableSlots.length === 1){
      S.preferredSlot = availableSlots[0].slot;
    }
  }

  try{
    const res  = await fetch(`/api/rooms/${roomId}/join`,{
      method:"POST",
      headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
      body: JSON.stringify({player_name:name, player_id:S.playerId,
                            player_color: S.selectedColor || COLOR_PALETTE[0],
                            player_skin:  S.selectedSkin  || getSelectedSkin(),
                            preferred_slot: S.preferredSlot || null}),
    });
    const data = await res.json();
    if(!res.ok) throw new Error(data.detail||data.error||"Could not join");
    S.preferredSlot = null;  // clear after use
    S.roomId = roomId;
    S.pidToName[S.playerId] = name;
    localStorage.setItem("playerName", name);
    if(data.host_id) S.hostId = data.host_id;
    if(data.slots) data.slots.forEach(sl => { if(sl.pid && sl.name) S.pidToName[sl.pid] = sl.name; });
    enterRoom(roomId, data.status==="playing");
  }catch(e){ document.getElementById("joinError").textContent = e.message; }
}

/** Show a modal slot-picker dialog. Returns chosen slot number or null if dismissed. */
function showSlotPicker(labels, slotNumbers,
    title="Choose your slot",
    subtitle="Pick the position you want to play in"){
  return new Promise(resolve => {
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9999;"
                          + "display:flex;align-items:center;justify-content:center";
    const box = document.createElement("div");
    box.style.cssText = "background:#1a1a2e;border:2px solid var(--border);border-radius:14px;"
                      + "padding:24px 28px;max-width:360px;width:90%;text-align:center";
    box.innerHTML = `<h3 style="margin:0 0 6px">${title}</h3>
      <p style="color:var(--muted);font-size:.83rem;margin:0 0 16px">${subtitle}</p>
      <div style="display:flex;flex-direction:column;gap:9px">
        ${labels.map((l,i) => `<button onclick="this.closest('.sp-overlay').resolve(${slotNumbers[i]})"
          style="padding:10px 18px;border-radius:8px;border:1.5px solid var(--acc);
                 background:#0e0e1e;color:var(--acc);font-size:.92rem;cursor:pointer;
                 transition:.15s;text-align:left"
          onmouseover="this.style.background='var(--acc)';this.style.color='#000'"
          onmouseout="this.style.background='#0e0e1e';this.style.color='var(--acc)'">${l}</button>`).join("")}
        <button onclick="this.closest('.sp-overlay').resolve(null)"
          style="margin-top:4px;padding:7px;border-radius:8px;border:1.5px solid var(--border);
                 background:none;color:var(--muted);font-size:.82rem;cursor:pointer">Keep current slot</button>
      </div>`;
    overlay.classList.add("sp-overlay");
    overlay.resolve = (v) => { document.body.removeChild(overlay); resolve(v); };
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  });
}

// ═══════════════════════════════════════════════════════════ ROOM ENTRY
function enterRoom(roomId, alreadyPlaying){
  // Persist so a page refresh can reconnect
  localStorage.setItem("roomId",   roomId);
  localStorage.setItem("gameType", S.gameType);

  if(S.sse){ S.sse.close(); S.sse = null; }
  S.sse = new EventSource(`/api/rooms/${roomId}/stream`);
  S.sse.onmessage  = onMsg;
  S.sse.onerror    = ()=>console.warn("SSE reconnecting…");

  // Always start with a clean ready button regardless of how we got here
  resetReadyBtn();

  document.getElementById("displayRoomId").textContent = roomId.toUpperCase();
  document.getElementById("waitGameType").textContent  =
    S.gameType==="crash_bash"?"⚽ Crash Bash":S.gameType==="pogo_painter"?"🎨 Pogo Painter":S.gameType==="ice_battle"?"🧊 Ice Battle":"💥 TNT Battle";

  if(alreadyPlaying){ showScreen("gameScreen"); startInputLoop(); }
  else { showScreen("waitScreen"); renderWaitSlots([]); }
}

// ═══════════════════════════════════════════════════════════ WAITING ROOM
function renderWaitStyleBar(){
  const host = document.getElementById("waitStyleBar");
  if(!host) return;
  const curColor = S.selectedColor || COLOR_PALETTE[0];
  const curSkin  = S.selectedSkin  || getSelectedSkin();
  const swatches = COLOR_PALETTE.map(c =>
    `<span class="lpr-swatch${c===curColor?" sel":""}" style="background:${c}" onclick="pickColor('${c}','waitStyleBar');renderWaitStyleBar()"></span>`
  ).join("");
  const skins = PLAYER_SKINS.map(sk =>
    `<button type="button" class="lpr-skin-btn${sk.id===curSkin?" sel":""}" onclick="selectSkin('${sk.id}');renderWaitStyleBar()">${sk.label}</button>`
  ).join("");
  host.innerHTML = `<div style="font-size:.75rem;color:var(--muted);margin-bottom:6px">Your Color &amp; Skin (live sync)</div><div class="lpr-swatches" style="margin-bottom:6px">${swatches}</div><div class="lpr-skins">${skins}</div>`;
}

function renderWaitSlots(slots){
  const c = document.getElementById("waitSlots");
  if(!slots.length){ c.innerHTML = '<div class="notice">Connecting…</div>'; return; }

  const isTeamMode = slots.some(s => s.team);
  const iAmInRoom  = slots.some(s => s.pid === S.playerId);
  const myKit      = S.selectedColor || COLOR_PALETTE[0];

  const kitBanner = slots.length > 1 ? `
    <div style="display:flex;align-items:center;gap:8px;padding:7px 14px;
                margin-bottom:6px;background:rgba(255,255,255,.04);
                border:1.5px solid var(--border);border-radius:8px;font-size:.8rem;color:var(--muted)">
      👕 Your kit:
      <span style="display:inline-block;width:20px;height:20px;border-radius:5px;
                   background:${myKit};border:2px solid rgba(255,255,255,.25);flex-shrink:0"></span>
      <span style="color:var(--text)">${myKit}</span>
      <span style="margin-left:auto;font-size:.72rem;opacity:.7">(opponents see their own kit)</span>
    </div>` : "";

  const TEAM_COLORS = {A:"#E05050", B:"#5080E0"};
  const teamHeader = isTeamMode ? `
    <div style="display:flex;gap:8px;margin-bottom:8px">
      <div style="flex:1;background:rgba(224,80,80,.12);border:1.5px solid #E05050;
                  border-radius:8px;padding:8px 10px;font-size:.8rem;text-align:center">
        <span style="color:#E05050;font-weight:700">🔴 Team A</span><br>
        <span style="color:var(--muted);font-size:.72rem">Slots 1 &amp; 3 · Top + Left</span>
      </div>
      <div style="flex:1;background:rgba(80,128,224,.12);border:1.5px solid #5080E0;
                  border-radius:8px;padding:8px 10px;font-size:.8rem;text-align:center">
        <span style="color:#5080E0;font-weight:700">🔵 Team B</span><br>
        <span style="color:var(--muted);font-size:.72rem">Slots 2 &amp; 4 · Bottom + Right</span>
      </div>
    </div>` : "";

  window._lastSlots = slots;  // cache so pickSlot() can read current state
  c.innerHTML = kitBanner + teamHeader + slots.map(s=>{
    const isYou        = s.pid === S.playerId;
    const isBotDefault = s.is_bot && !isYou;           // bot placeholder, no human here
    const isEmptyHuman = !s.is_bot && !s.filled;       // genuine empty human slot
    // Player can move here if: they are in the room AND
    // the slot is either an empty human slot OR a displaceable bot slot
    const canMove = iAmInRoom && !isYou &&
                    (isEmptyHuman || (isBotDefault && s.displaceable));

    let cls = "wait-slot";
    if(isBotDefault && !canMove) cls += " bot-slot";
    else if(isBotDefault)        cls += " bot-slot slot-displaceable";
    else if(s.filled)            cls += " human-filled";
    if(isYou)                    cls = "wait-slot you";
    if(canMove && isEmptyHuman)  cls += " slot-pickable";

    const icon = isYou        ? "👤"
               : isBotDefault ? "🤖"
               : s.filled     ? "👤"
               : "⬜";

    const name = isYou        ? s.name + " (you)"
               : isBotDefault && canMove ? s.name + " — click to take this slot"
               : isBotDefault ? s.name
               : s.filled     ? s.name
               : canMove      ? "Click to move here"
               : "Waiting…";

    const badge = isYou    ? `<button class="btn-move" onclick="pickSlot(${s.slot})">↕ Switch slot</button>`
                : canMove  ? `<button class="btn-move" onclick="pickSlot(${s.slot})">➡ Take slot ${s.slot}</button>`
                : isBotDefault ? "🤖 Bot"
                : s.filled ? (s.ready ? "✅ Ready" : "⏳ Waiting")
                : "";

    let teamBadge = "";
    if(isTeamMode && s.team){
      const tc = TEAM_COLORS[s.team] || "#888";
      teamBadge = `<span style="font-size:.72rem;font-weight:700;color:${tc};margin-left:4px">${s.team==="A"?"🔴":"🔵"} Team ${s.team}</span>`;
    }

    const dotStyle = isYou ? `style="background:${myKit}"` : "";
    const clickHandler = canMove ? `onclick="pickSlot(${s.slot})"` : "";
    return `<div class="${cls}" ${clickHandler}>
      <div class="wait-dot" ${dotStyle}></div>
      <span class="wait-name">${icon} <strong>Slot ${s.slot}</strong> — ${name}${teamBadge}</span>
      <span class="wait-status">${badge}</span>
    </div>`;
  }).join("");
}

async function pickSlot(slotNumber){
  if(!S.roomId) return;
  // If clicking own slot, show the full slot picker instead
  const mySlot = (window._lastSlots||[]).find(s=>s.pid===S.playerId);
  if(mySlot && mySlot.slot === slotNumber){
    const slots = window._lastSlots || [];
    const available = slots.filter(s =>
      s.slot !== slotNumber &&
      ((!s.is_bot && !s.filled) || (s.is_bot && s.displaceable))
    );
    if(!available.length){ return; }  // nowhere to go
    const TEAM_COLORS = {A:"🔴",B:"🔵"};
    const labels = available.map(s=>{
      const t = s.team ? ` ${TEAM_COLORS[s.team]||""} Team ${s.team}` : "";
      const b = s.is_bot ? " (replaces bot)" : "";
      return `Slot ${s.slot}${t}${b}`;
    });
    const choice = await showSlotPicker(labels, available.map(s=>s.slot),
      "Switch your slot", `Currently in Slot ${slotNumber} — pick a new position`);
    if(choice === null) return;
    slotNumber = choice;
  }
  try{
    const res = await fetch(`/api/rooms/${S.roomId}/pick_slot`,{
      method: "POST",
      headers: {"Content-Type":"application/json","X-Player-Id": S.playerId},
      body: JSON.stringify({slot: slotNumber, player_id: S.playerId}),
    });
    if(!res.ok){
      const d = await res.json();
      alert(d.detail || "Could not switch slot");
    }
    // Server broadcasts player_joined → renderWaitSlots refreshes automatically
  } catch(e){ console.error("pickSlot error", e); }
}

let readySent = false;

function resetReadyBtn(){
  readySent = false;
  const btn = document.getElementById("readyBtn");
  if(btn){
    btn.textContent = "✅ Ready";
    btn.disabled    = false;
  }
}

async function sendReady(){
  _cdVoice.unlock();
  if(readySent) return;
  readySent = true;
  const btn = document.getElementById("readyBtn");
  btn.textContent = "✅ Waiting for others…";
  btn.disabled    = true;
  await fetch(`/api/rooms/${S.roomId}/ready`,{
    method:"POST",
    headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
    body: JSON.stringify({player_id:S.playerId}),
  });
}

function leaveRoom(){
  // Tell the server to remove us from the waiting room so we can rejoin
  // later (e.g. after changing name). Best-effort — ignore network errors.
  if(S.roomId){
    fetch(`/api/rooms/${S.roomId}/leave`, {
      method: "POST",
      headers: { "X-Player-Id": S.playerId },
    }).catch(()=>{});
  }
  localStorage.removeItem("roomId");
  localStorage.removeItem("gameType");
  localStorage.removeItem("localMode");
  localStorage.removeItem("localHumanCount");
  if(S.sse){ S.sse.close(); S.sse = null; }
  S.roomId = null;
  resetReadyBtn();
  showScreen("lobbyScreen");
}

// ═══════════════════════════════════════════════════════════ SSE HANDLER
function onMsg(ev){
  let msg; try{ msg = JSON.parse(ev.data); }catch{ return; }
  const evt = msg._event;

  // Always capture host_id if the server sends it
  if(msg.host_id) S.hostId = msg.host_id;

  // Build / update pid → name map from any slot data the server sends
  if(msg.slots){
    msg.slots.forEach(sl => {
      if(sl.pid && sl.name) S.pidToName[sl.pid] = sl.name;
    });
  }

  if(evt==="waiting"||evt==="player_joined"||evt==="ready_update"||evt==="player_left"){
    renderWaitSlots(msg.slots||[]);
    // game_starting event handles the actual transition; skip here to avoid
    // starting the input loop before the game object exists on the server
    if(msg.status==="playing" && !S.inputLoop){ showScreen("gameScreen"); startInputLoop(); }
    const humans = (msg.slots||[]).filter(s=>!s.is_bot);
    const filled = humans.filter(s=>s.filled).length;
    const total  = humans.length;
    document.getElementById("waitStatus").textContent =
      `${filled}/${total} humans joined`;
    return;
  }

  // Host triggered a rematch — all players silently return to waiting screen
  if(evt==="rematch_called"){
    stopInputLoop();
    S.keys = {};
    _hideCountdown();
    document.getElementById("gameOverlay").classList.remove("show");
    renderWaitSlots(msg.slots||[]);
    resetReadyBtn();
    // Solo-vs-bots room: human_slots==1 so server starts immediately;
    // wait for game_starting event to switch to game screen.
    showScreen("waitScreen");
    return;
  }

  if(evt==="game_starting"){
    showScreen("gameScreen");
    startInputLoop();
    _syncJumpBtn(S.gameType);
    // On touch devices auto-fullscreen so the arena fills the screen immediately
    if(window.matchMedia("(pointer:coarse)").matches && !_isFullscreen()){
      if(_fsSupported){
        const el  = document.getElementById("gameScreen");
        const req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen;
        if(req) req.call(el).catch(() => _enterFakeFS());
        else _enterFakeFS();
      } else {
        _enterFakeFS();
      }
    }
    // Show "3" immediately so the screen isn't blank while waiting for first countdown tick
    _showCountdown(3);
  }

  if(evt==="countdown"){
    // Make sure we're on the game screen (in case game_starting was missed)
    const gs = document.getElementById("gameScreen");
    if(!gs.classList.contains("active")){ showScreen("gameScreen"); startInputLoop(); }
    _showCountdown(msg.count);
  }

  if(msg.game_type){
    const firstFrame = !S.lastState;
    S.lastState = msg;
    renderGame(msg); updateHud(msg);
    // On the very first game-state frame the HUD/controls may not have their
    // final layout height yet (especially on mobile).  Schedule a second render
    // after two animation frames so getBoundingClientRect returns settled values.
    if(firstFrame){
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if(S.lastState) renderGame(S.lastState);
      }));
    }
    if(msg.game_over){ stopInputLoop(); showGameOver(msg); }

  }
}

// ═════════════════════════════════════════════════════════ COUNTDOWN VOICE - MALE ONLY
const _cdVoice = {
  _synth: window.speechSynthesis || null,
  _voice: null,
  _unlocked: false,
  _pending: null,

  // List of known male voice names across all platforms
  _MALE_NAMES: /\b(alex|daniel|fred|thomas|oliver|george|arthur|rishi|aaron|david|james|john|paul|mark|eric|brian|guy|carlos|diego|jorge|luca|reed|rock|sandy|wayne|viktor|stefan|yannick|eddy|nicolas|neel|aarav|otoya|ichiro|ryan|tom|gordon|lee|bruce|felix|hans|henrik|tarik|onur|mehmet|ali|junior|microsoft|googleuk|google-uk|en-us-x-sfg|en-us-x-iob|en-us-x-iom|en-gb-x-rjs|en-gb-x-gbd)\b/i,

  _isMale(v){
    const n = (v.name + " " + v.voiceURI).toLowerCase();
    // Check explicit male name patterns
    if(this._MALE_NAMES.test(n)) return true;
    // Check for "male" keyword in the name
    if(/\bmale\b/i.test(n) && !/female/i.test(n)) return true;
    // Android specific: Google voices that don't specify gender
    if(/google/i.test(n) && /male/i.test(n)) return true;
    // Default to false - we only want explicit male voices
    return false;
  },

  _pickVoice(){
    if(!this._synth) return;
    const voices = this._synth.getVoices();
    if(!voices.length) return;
    
    console.log("[Voice] Available voices:", voices.map(v => v.name + " (" + v.lang + ")").join(", "));
    
    // Priority 1: Find an explicit male English voice
    let picked = voices.find(v => /^en/i.test(v.lang) && this._isMale(v));
    
    // Priority 2: Any voice with "male" in the name (any language)
    if(!picked){
      picked = voices.find(v => v.name.toLowerCase().includes("male"));
    }
    
    // Priority 3: Any English voice (fallback - will use low pitch)
    if(!picked){
      picked = voices.find(v => /^en/i.test(v.lang));
    }
    
    // Priority 4: First available voice
    if(!picked && voices.length){
      picked = voices[0];
    }
    
    this._voice = picked;
    console.log("[Voice] Selected:", this._voice ? this._voice.name : "NONE", 
                "| Is male:", this._voice ? this._isMale(this._voice) : false);
  },

  init(){
    if(!this._synth) return;
    this._pickVoice();
    this._synth.onvoiceschanged = () => this._pickVoice();
  },

  unlock(){
    _sfx.unlock();   // also unlock the Web Audio context on this gesture
    if(this._unlocked || !this._synth) return;
    const u = new SpeechSynthesisUtterance("\u00a0");
    u.volume = 0;
    u.onend  = () => {
      this._unlocked = true;
      if(this._pending){
        const { text, opts } = this._pending;
        this._pending = null;
        this._fire(text, opts);
      }
    };
    this._synth.speak(u);
  },

  speak(text, opts = {}){
    if(!this._synth) return;
    if(!this._unlocked){
      this._pending = { text, opts };
      return;
    }
    this._fire(text, opts);
  },

  _fire(text, { pitch = 1, rate = 0.85, volume = 1 } = {}){
    this._synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    
    // Use the selected voice (preferring male if found)
    if(this._voice) u.voice = this._voice;
    
    // Force a deep, masculine pitch regardless of which voice was selected
    // Lower pitch = deeper voice (0.4-0.6 sounds most masculine)
    // Even if we got a female voice, this makes it sound male
    u.pitch  = 0.5;   // Deep, masculine pitch
    u.rate   = rate;
    u.volume = volume;
    u.lang   = "en-US";
    
    this._synth.speak(u);
  }
};
_cdVoice.init();

function _speakCountdown(count){
  if(count > 0){
    _cdVoice.speak(String(count), { pitch: 0.85, rate: 0.78, volume: 1 });
  } else {
    _cdVoice.speak("Go!", { pitch: 1.25, rate: 1.1, volume: 1 });
  }
}

// ── iOS-safe audio engine using Web Audio API ──────────────────────────
// iOS Safari blocks HTMLAudioElement unless created inside a tap handler.
// Web Audio API decodes once into an AudioBuffer and plays via AudioContext,
// which is unlocked on the first user gesture (same tap that calls _cdVoice.unlock).
const _sfx = {
  _ctx: null,
  _buf: null,        // decoded AudioBuffer for cortex-laugh
  _unlocked: false,

  // Call once from any user-gesture handler (already done via _cdVoice.unlock)
  unlock(){
    if(this._unlocked) return;
    try {
      this._ctx = new (window.AudioContext || window.webkitAudioContext)();
      // Resume context – required on iOS after creation
      if(this._ctx.state === "suspended") this._ctx.resume();
      this._unlocked = true;
      this._load();
    } catch(e){ console.warn("[sfx] AudioContext failed:", e); }
  },

  _load(){
    if(!this._ctx || this._buf) return;
    fetch("sounds/cortex-laugh.mp3")
      .then(r => r.arrayBuffer())
      .then(ab => this._ctx.decodeAudioData(ab, buf => { this._buf = buf; }))
      .catch(e => console.warn("[sfx] load failed:", e));
  },

  // Play the buffer once; call onDone() when it ends (or immediately on failure)
  play(onDone){
    if(!this._ctx || !this._buf){
      // AudioContext not ready yet – try unlocking now then play once loaded
      if(onDone) onDone();
      return;
    }
    try {
      if(this._ctx.state === "suspended") this._ctx.resume();
      const src = this._ctx.createBufferSource();
      src.buffer = this._buf;
      src.connect(this._ctx.destination);
      if(onDone) src.onended = onDone;
      src.start(0);
    } catch(e){
      console.warn("[sfx] play failed:", e);
      if(onDone) onDone();
    }
  }
};

function _playCortexLaughTwice(){
  _sfx.play(() => {
    setTimeout(() => _sfx.play(), 300);
  });
}

function _speakGameOver(state){
  const winP = state.winner && state.players && state.players[state.winner];
  setTimeout(() => {
    // ── Team mode: use winner_display which contains both teammate names ──
    if(state.team_mode && state.winner_display){
      const phrase = state.winner_display.replace("WIN!", "win!").replace("WINS!", "wins!");
      if(!_cdVoice._synth){ _playCortexLaughTwice(); return; }
      _cdVoice._synth.cancel();
      const u = new SpeechSynthesisUtterance(phrase);
      if(_cdVoice._voice) u.voice = _cdVoice._voice;
      u.pitch = 0.5; u.rate = 0.82; u.volume = 1; u.lang = "en-US";
      u.onend = () => _playCortexLaughTwice();
      _cdVoice._synth.speak(u);
      return;
    }

    // ── Free-for-all: single winner ──
    if(!winP){ _playCortexLaughTwice(); return; }
    const name = winP.name
      || S.pidToName[winP.player_id]
      || `Player ${winP.number}`;
    const phrase = `${name} wins!`;
    if(!_cdVoice._synth){ _playCortexLaughTwice(); return; }
    _cdVoice._synth.cancel();
    const u = new SpeechSynthesisUtterance(phrase);
    if(_cdVoice._voice) u.voice = _cdVoice._voice;
    u.pitch = 0.5; u.rate = 0.82; u.volume = 1; u.lang = "en-US";
    u.onend = () => _playCortexLaughTwice();
    _cdVoice._synth.speak(u);
  }, 400);
}

// ═══════════════════════════════════════════════════════════ COUNTDOWN
function _showCountdown(count){
  const overlay = document.getElementById("countdownOverlay");
  const numEl   = document.getElementById("countdownNumber");
  const goEl    = document.getElementById("countdownGo");

  overlay.classList.add("show");

  if(count > 0){
    goEl.style.display  = "none";
    numEl.style.display = "block";
    numEl.textContent   = count;
    // Restart animation: remove then force reflow then re-add
    numEl.style.animation = "none";
    void numEl.offsetWidth;   // force reflow
    numEl.style.animation = "";
    _speakCountdown(count);
  } else {
    // count === 0  →  "GO!"
    numEl.style.display = "none";
    goEl.style.display  = "block";
    goEl.style.animation = "none";
    void goEl.offsetWidth;
    goEl.style.animation = "";
    _speakCountdown(0);
    setTimeout(_hideCountdown, 800);
  }
}

function _hideCountdown(){
  const overlay = document.getElementById("countdownOverlay");
  overlay.classList.remove("show");
  // Reset for next use
  const numEl = document.getElementById("countdownNumber");
  const goEl  = document.getElementById("countdownGo");
  if(numEl){ numEl.style.display = "block"; numEl.textContent = ""; }
  if(goEl) { goEl.style.display  = "none"; }
}

// ═══════════════════════════════════════════════════════════ INPUT
function buildInput(){
  const k = S.keys;
  const action = !!(k[keyBindings.action]) || _actionLatch;
  _actionLatch = false;   // consume latch — clears after exactly one poll
  const jump = !!(k[keyBindings.jump]) || _jumpLatch;
  _jumpLatch = false;
  return {
    up:     !!(k[keyBindings.up]),    down:  !!(k[keyBindings.down]),
    left:   !!(k[keyBindings.left]),  right: !!(k[keyBindings.right]),
    action, jump,
  };
}

function startInputLoop(){
  stopInputLoop();
  S.inputLoop = setInterval(()=>{
    if(!S.roomId) return;
    fetch(`/api/rooms/${S.roomId}/input`,{
      method:"POST",
      headers:{"Content-Type":"application/json","X-Player-Id":S.playerId},
      body: JSON.stringify({input:buildInput(), player_id:S.playerId}),
    }).catch(()=>{});
  }, 33);
}

function stopInputLoop(){
  if(S.inputLoop){ clearInterval(S.inputLoop); S.inputLoop = null; }
}

// ═══════════════════════════════════════════════════════════ MOBILE JOYSTICK
let _ctrlMode = localStorage.getItem('ctrlMode') || 'joy'; // 'joy' | 'dpad'

function toggleCtrlMode(){
  _ctrlMode = _ctrlMode === 'joy' ? 'dpad' : 'joy';
  localStorage.setItem('ctrlMode', _ctrlMode);
  _applyCtrlMode();
}

function _applyCtrlMode(){
  const zone  = document.getElementById('joystickZone');
  const dpad  = document.getElementById('dpad');
  const label = document.getElementById('ctrlToggle');
  if(_ctrlMode === 'dpad'){
    zone.style.display = 'none';
    dpad.style.display = 'block';
    if(label) label.textContent = 'Switch to Joystick';
  } else {
    zone.style.display = '';
    dpad.style.display = 'none';
    if(label) label.textContent = 'Switch to D-pad';
  }
  ['up','down','left','right'].forEach(d=>{ S.keys[keyBindings[d]] = false; });
}

// ── Joystick ──────────────────────────────────────────────────────────
(function(){
  const zone  = document.getElementById('joystickZone');
  const knob  = document.getElementById('joystickKnob');
  const arrows = {
    up: document.getElementById('joyUp'),
    dn: document.getElementById('joyDn'),
    lt: document.getElementById('joyLt'),
    rt: document.getElementById('joyRt'),
  };

  const RADIUS   = 44;
  const DEAD_AXIS = 8;

  let active = false, originX = 0, originY = 0;

  function getCenter(){
    const r = zone.getBoundingClientRect();
    return { x: r.left + r.width/2, y: r.top + r.height/2 };
  }

  function setArrow(id, on){ if(arrows[id]) arrows[id].classList.toggle('lit', on); }

  function applyJoy(dx, dy){
    const dist  = Math.hypot(dx, dy);
    const ratio = Math.min(dist, RADIUS) / (dist || 1);
    knob.style.transform = `translate(calc(-50% + ${dx*ratio}px), calc(-50% + ${dy*ratio}px))`;

    const goLeft  = dx < -DEAD_AXIS;
    const goRight = dx >  DEAD_AXIS;
    const goUp    = dy < -DEAD_AXIS;
    const goDn    = dy >  DEAD_AXIS;

    S.keys[keyBindings.left]  = goLeft;
    S.keys[keyBindings.right] = goRight;
    S.keys[keyBindings.up]    = goUp;
    S.keys[keyBindings.down]  = goDn;

    setArrow('lt', goLeft);
    setArrow('rt', goRight);
    setArrow('up', goUp);
    setArrow('dn', goDn);
  }

  function onStart(e){
    e.preventDefault();
    if(_ctrlMode !== 'joy') return;
    active = true;
    const touch = e.touches ? e.touches[0] : e;
    const c = getCenter();
    originX = c.x; originY = c.y;
    applyJoy(touch.clientX - originX, touch.clientY - originY);
  }

  function onMove(e){
    if(!active || _ctrlMode !== 'joy') return;
    e.preventDefault();
    const touch = e.touches ? e.touches[0] : e;
    applyJoy(touch.clientX - originX, touch.clientY - originY);
  }

  function onEnd(e){
    e.preventDefault();
    active = false;
    knob.style.transform = 'translate(-50%, -50%)';
    S.keys[keyBindings.up]    = false;
    S.keys[keyBindings.down]  = false;
    S.keys[keyBindings.left]  = false;
    S.keys[keyBindings.right] = false;
    setArrow('up',false); setArrow('dn',false);
    setArrow('lt',false); setArrow('rt',false);
  }

  zone.addEventListener('touchstart',  onStart, {passive:false});
  zone.addEventListener('touchmove',   onMove,  {passive:false});
  zone.addEventListener('touchend',    onEnd,   {passive:false});
  zone.addEventListener('touchcancel', onEnd,   {passive:false});
  zone.addEventListener('mousedown',   onStart);
  window.addEventListener('mousemove', e=>{ if(active) onMove(e); });
  window.addEventListener('mouseup',   e=>{ if(active) onEnd(e); });
})();

// ── D-pad ─────────────────────────────────────────────────────────────
(function(){
  const MAP = {dpUp:'up', dpDn:'down', dpLt:'left', dpRt:'right'};

  function setDpadKey(binding, val){
    S.keys[keyBindings[binding]] = val;
    const elId = Object.keys(MAP).find(k => MAP[k] === binding);
    if(elId){
      const el = document.getElementById(elId);
      if(el) el.classList.toggle('pressed', val);
    }
  }

  const _dpTouches = {};

  function dpStart(e){
    e.preventDefault();
    if(_ctrlMode !== 'dpad') return;
    for(const t of e.changedTouches){
      const el = document.elementFromPoint(t.clientX, t.clientY);
      if(!el) continue;
      const dir = MAP[el.id];
      if(dir){ _dpTouches[t.identifier] = dir; setDpadKey(dir, true); }
    }
  }

  function dpEnd(e){
    e.preventDefault();
    for(const t of e.changedTouches){
      const dir = _dpTouches[t.identifier];
      if(dir){ delete _dpTouches[t.identifier]; setDpadKey(dir, false); }
    }
  }

  function dpMove(e){
    e.preventDefault();
    if(_ctrlMode !== 'dpad') return;
    for(const t of e.changedTouches){
      const el = document.elementFromPoint(t.clientX, t.clientY);
      const newDir = el ? MAP[el.id] : null;
      const oldDir = _dpTouches[t.identifier];
      if(oldDir !== newDir){
        if(oldDir) setDpadKey(oldDir, false);
        if(newDir){ _dpTouches[t.identifier] = newDir; setDpadKey(newDir, true); }
        else delete _dpTouches[t.identifier];
      }
    }
  }

  const dpad = document.getElementById('dpad');
  dpad.addEventListener('touchstart',  dpStart, {passive:false});
  dpad.addEventListener('touchmove',   dpMove,  {passive:false});
  dpad.addEventListener('touchend',    dpEnd,   {passive:false});
  dpad.addEventListener('touchcancel', dpEnd,   {passive:false});
  Object.keys(MAP).forEach(id=>{
    const el = document.getElementById(id);
    if(!el) return;
    el.addEventListener('mousedown', ()=>setDpadKey(MAP[id], true));
    el.addEventListener('mouseup',   ()=>setDpadKey(MAP[id], false));
    el.addEventListener('mouseleave',()=>setDpadKey(MAP[id], false));
  });
})();

_applyCtrlMode();

// ═══════════════════════════════════════════════════════════ ACTION LATCH
let _actionLatch = false;
let _jumpLatch   = false;

function latchAction(){
  _actionLatch = true;
}

function latchJump(){
  _jumpLatch = true;
}

(function(){
  const btn = document.getElementById("actionBtn");
  btn.addEventListener("touchstart",  e=>{ e.preventDefault(); latchAction(); btn.style.transform="scale(.88)"; }, {passive:false});
  btn.addEventListener("touchend",    e=>{ e.preventDefault(); btn.style.transform=""; }, {passive:false});
  btn.addEventListener("touchcancel", e=>{ e.preventDefault(); btn.style.transform=""; }, {passive:false});
  btn.addEventListener("mousedown",  ()=>{ latchAction(); btn.style.transform="scale(.88)"; });
  btn.addEventListener("mouseup",    ()=>{ btn.style.transform=""; });
})();

(function(){
  const btn = document.getElementById("jumpBtn");
  if(!btn) return;
  btn.addEventListener("touchstart",  e=>{ e.preventDefault(); latchJump(); btn.style.transform="scale(.88)"; }, {passive:false});
  btn.addEventListener("touchend",    e=>{ e.preventDefault(); btn.style.transform=""; }, {passive:false});
  btn.addEventListener("touchcancel", e=>{ e.preventDefault(); btn.style.transform=""; }, {passive:false});
  btn.addEventListener("mousedown",  ()=>{ latchJump(); btn.style.transform="scale(.88)"; });
  btn.addEventListener("mouseup",    ()=>{ btn.style.transform=""; });
})();

/** Show jump button only during tnt_battle on touch devices */
/** Show jump button on touch devices for all game types */
function _syncJumpBtn(gameType){
  const btn = document.getElementById("jumpBtn");
  if(!btn) return;
  const isTouch = window.matchMedia("(pointer:coarse)").matches;
  btn.style.display = isTouch ? "flex" : "none";
  btn.style.alignItems = "center";
  btn.style.justifyContent = "center";
}

document.getElementById("mobileControls").style.display =
  window.matchMedia("(pointer:coarse)").matches ? "flex" : "none";
  // Sync jump button visibility on load too
_syncJumpBtn(S.gameType);
// Re-measure after controls appear so canvas height is correct
if(window.matchMedia("(pointer:coarse)").matches){
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if(S.lastState) renderGame(S.lastState);
  }));
}

// ═══════════════════════════════════════════════════════════ CANVAS
const canvas = document.getElementById("gameCanvas");
const ctx    = canvas.getContext("2d");

// ── 500 lbs weight sprite ─────────────────────────────────────────────
const _weightImg = new Image();
_weightImg.src = "sounds/500-ibs.png";

function resizeCanvas(W, H){
  const isFS     = _isFullscreen();
  const isMobile = window.matchMedia("(pointer:coarse)").matches;

  // Use visualViewport as primary source on mobile (most reliable for accounting for URL bar, etc.)
  let vvW, vvH;
  
  if(window.visualViewport){
    vvW = Math.round(window.visualViewport.width);
    vvH = Math.round(window.visualViewport.height);
  } else {
    vvW = window.innerWidth;
    vvH = window.innerHeight;
  }

  // On mobile, use the visual viewport directly for maximum space
  const bodyW = isMobile ? vvW : (document.documentElement.clientWidth || vvW);

  const hudEl = document.querySelector(".game-hud");
  const mobEl = document.getElementById("mobileControls");

  const hudH = hudEl ? Math.ceil(hudEl.getBoundingClientRect().height) || 44 : 44;
  const mobH = (mobEl && mobEl.style.display !== "none")
    ? Math.ceil(mobEl.getBoundingClientRect().height) || 0
    : 0;

  const usedH = hudH + mobH;

  // Width: use full available width on mobile
  const mxW = isFS ? vvW : (isMobile ? vvW : Math.min(bodyW, 800));
  
  // Height: maximize usage on mobile (no extra padding), use remaining space
  const pad = isFS ? 0 : (isMobile ? 0 : 8);
  const mxH = Math.max(vvH - usedH - pad, 80);

  // Calculate scale to fit within available space while maintaining aspect ratio
  const sc = Math.min(mxW / W, mxH / H);

  // Apply the calculated dimensions
  canvas.style.width  = Math.floor(W * sc) + "px";
  canvas.style.height = Math.floor(H * sc) + "px";
  canvas.width  = W;   // internal resolution
  canvas.height = H;   // internal resolution
  canvas._scale = sc;
}
const _fsSupported = !!(
  document.documentElement.requestFullscreen ||
  document.documentElement.webkitRequestFullscreen ||
  document.documentElement.mozRequestFullScreen
);

let _fakeFS = false;

function toggleFullscreen(){
  const el   = document.getElementById("gameScreen");
  const inFS = _isFullscreen();

  if(!inFS){
    if(_fsSupported){
      const req = el.requestFullscreen       ||
                  el.webkitRequestFullscreen  ||
                  el.mozRequestFullScreen;
      if(req){
        req.call(el).then(_tryLockLandscape).catch(() => {
          const req2 = document.documentElement.requestFullscreen ||
                       document.documentElement.webkitRequestFullscreen;
          if(req2) req2.call(document.documentElement).then(_tryLockLandscape).catch(_enterFakeFS);
        });
        return;
      }
    }
    _enterFakeFS();
  } else {
    if(_fakeFS){
      _exitFakeFS();
    } else {
      const exit = document.exitFullscreen        ||
                   document.webkitExitFullscreen  ||
                   document.mozCancelFullScreen   ||
                   document.msExitFullscreen;
      if(exit) exit.call(document);
    }
  }
}

function _isFullscreen(){
  return _fakeFS || !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement
  );
}

function _enterFakeFS(){
  _fakeFS = true;
  document.getElementById("gameScreen").classList.add("fake-fs");
  document.body.classList.add("fs-open");
  window.scrollTo(0, 0);
  _tryLockLandscape();
  _updateFsBtn();
  setTimeout(() => { if(S.lastState) renderGame(S.lastState); }, 60);
}

function _exitFakeFS(){
  _fakeFS = false;
  document.getElementById("gameScreen").classList.remove("fake-fs");
  document.body.classList.remove("fs-open");
  _tryUnlockOrientation();
  _updateFsBtn();
  setTimeout(() => { if(S.lastState) renderGame(S.lastState); }, 60);
}

// Best-effort landscape lock while in fullscreen on mobile.
// Only works on browsers that support the Screen Orientation Lock API
// (mostly Android Chrome, and only inside an active fullscreen/user-gesture
// context) — silently no-ops everywhere else, including iOS Safari.
function _tryLockLandscape(){
  const isMobile = window.matchMedia("(pointer:coarse)").matches;
  if(!isMobile) return;
  const orient = screen.orientation;
  if(orient && orient.lock){
    orient.lock("landscape").catch(() => {});
  }
}
function _tryUnlockOrientation(){
  const orient = screen.orientation;
  if(orient && orient.unlock) orient.unlock();
}

const _SVG_EXPAND  = '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>';
const _SVG_COMPRESS= '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/>';

function _updateFsBtn(){
  const inFS = _isFullscreen();
  const icon = document.getElementById("fsIcon");
  const btn  = document.getElementById("fsBtn");
  if(icon) icon.innerHTML = inFS ? _SVG_COMPRESS : _SVG_EXPAND;
  if(btn)  btn.title      = inFS ? "Exit fullscreen" : "Fullscreen";
  if(S.lastState) renderGame(S.lastState);
}

function _onNativeFsChange(){
  if(!_isFullscreen()) _tryUnlockOrientation();
  _updateFsBtn();
}
document.addEventListener("fullscreenchange",       _onNativeFsChange);
document.addEventListener("webkitfullscreenchange", _onNativeFsChange);
document.addEventListener("mozfullscreenchange",    _onNativeFsChange);

// ═══════════════════════════════════════════════════════════ GAMEPAD CONNECT FEEDBACK
// The Gamepad API works for ANY USB/Bluetooth controller the OS+browser expose
// as a "standard" HID gamepad — Xbox, PlayStation (DualShock/DualSense over
// USB or Bluetooth), Switch Pro, and most generic USB pads all normalize to
// the same button/axis layout that controls.js already reads. This just adds
// instant visual confirmation instead of waiting for the next poll, and logs
// non-standard mappings so odd controllers are easy to diagnose.
let _gpToastTimer = null;
function _showGpToast(text, isDisconnect){
  let el = document.querySelector(".gp-toast");
  if(!el){
    el = document.createElement("div");
    el.className = "gp-toast";
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.toggle("gp-out", !!isDisconnect);
  requestAnimationFrame(() => el.classList.add("show"));
  clearTimeout(_gpToastTimer);
  _gpToastTimer = setTimeout(() => el.classList.remove("show"), 2200);
}

window.addEventListener("gamepadconnected", (e) => {
  const gp = e.gamepad;
  if(gp.mapping !== "standard"){
    console.warn(`Gamepad "${gp.id}" reports a non-standard mapping (${gp.mapping || "none"}); buttons may be offset.`);
  }
  _showGpToast(`🎮 Controller connected: ${gp.id.slice(0, 34)}`, false);
});

window.addEventListener("gamepaddisconnected", (e) => {
  _showGpToast(`🎮 Controller disconnected (slot ${e.gamepad.index})`, true);
});

document.addEventListener("keydown", e => {
  if(e.key === "Escape" && _fakeFS){ _exitFakeFS(); return; }
  if((e.key === "f" || e.key === "F")){
    const gs = document.getElementById("gameScreen");
    if(gs && gs.classList.contains("active")) toggleFullscreen();
  }
});

let _resizeTimer = null;
function _onViewportChange(){
  if(_resizeTimer) clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => {
    _resizeTimer = null;
    // Double rAF: first frame lets browser reflow (URL bar / keyboard resize),
    // second frame ensures getBoundingClientRect values are fully settled.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if(S.lastState) renderGame(S.lastState);
    }));
  }, 50);
}

if(window.visualViewport){
  window.visualViewport.addEventListener("resize",  _onViewportChange);
  window.visualViewport.addEventListener("scroll",  _onViewportChange);
} else {
  window.addEventListener("resize",             _onViewportChange);
}
window.addEventListener("orientationchange", () => {
  setTimeout(_onViewportChange, 200);
});

// Watch HUD and mobile-controls for height changes (URL-bar hide/show, etc.)
if(typeof ResizeObserver !== "undefined"){
  const _layoutObserver = new ResizeObserver(_onViewportChange);
  const _hudEl  = document.querySelector(".game-hud");
  const _mobCtl = document.getElementById("mobileControls");
  if(_hudEl)  _layoutObserver.observe(_hudEl);
  if(_mobCtl) _layoutObserver.observe(_mobCtl);
}

function renderGame(s){
  const ps = applyPersonalKit(s);   // apply local player's kit remapping
  resizeCanvas(ps.arena_w||800, ps.arena_h||600);
  if(ps.game_type==="crash_bash") renderCrashBash(ps);
  if(ps.game_type==="tnt_battle") renderTntBattle(ps);
  if(ps.game_type==="pogo_painter") renderPogoPainter(ps);
  if(ps.game_type==="ice_battle") renderIceBattle(ps);
}

function rr(x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.lineTo(x+w-r,y); ctx.arcTo(x+w,y,x+w,y+r,r);
  ctx.lineTo(x+w,y+h-r); ctx.arcTo(x+w,y+h,x+w-r,y+h,r);
  ctx.lineTo(x+r,y+h); ctx.arcTo(x,y+h,x,y+h-r,r);
  ctx.lineTo(x,y+r); ctx.arcTo(x,y,x+r,y,r);
  ctx.closePath();
}

function playerName(p){
  if(p.name) return p.name;           // server provides the real name (human or bot)
  return S.pidToName[p.player_id] || `P${p.number}`;
}

function drawPlayerLabel(p, overrideY){
  const sc   = canvas._scale || 1;
  // Keep label readable: minimum effective 10px on screen, max 13px
  const size = Math.round(Math.min(13, Math.max(10, 11 / sc)));
  ctx.fillStyle = "#000";
  ctx.font      = `bold ${size}px sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const label = playerName(p);
  const pw = p.w || p.size;
  const ph = p.h || p.size;
  const ey = (overrideY !== undefined) ? overrideY : p.y;
  ctx.fillText(label, p.x + pw/2, ey + ph/2);
}

// ═══════════════════════════════════════════════════════════ CRASH BASH (BALLISTIX ARENA STYLE)
const _cbArenaCache = {
  key: "",
  canvas: null,
};

function _cbBuildArenaCache(W, H, teamKey){
  const isCoarse = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer:coarse)").matches;
  const scale = Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 2);
  const key = `${W}x${H}|${teamKey}|${scale}`;
  if(_cbArenaCache.canvas && _cbArenaCache.key === key) return _cbArenaCache.canvas;

  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.round(W * scale));
  off.height = Math.max(1, Math.round(H * scale));
  const octx = off.getContext("2d");
  octx.scale(scale, scale);

  // Deep industrial outer void
  const bg = octx.createRadialGradient(W * 0.5, H * 0.45, Math.min(W, H) * 0.12, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
  bg.addColorStop(0, "#192229");
  bg.addColorStop(0.55, "#0d1216");
  bg.addColorStop(1, "#050709");
  octx.fillStyle = bg;
  octx.fillRect(0, 0, W, H);

  const padX = Math.max(36, Math.round(W * 0.085));
  const padY = Math.max(44, Math.round(H * 0.115));
  const aw = W - padX * 2;
  const ah = H - padY * 2;

  // Overhead gantry arch (inspired by reference image)
  octx.save();
  octx.strokeStyle = "#3a4247";
  octx.lineWidth = Math.max(10, Math.round(Math.min(W, H) * 0.026));
  octx.lineCap = "round";
  octx.beginPath();
  octx.moveTo(padX * 0.35, padY * 1.15);
  octx.quadraticCurveTo(W * 0.5, padY * 0.08, W - padX * 0.35, padY * 1.15);
  octx.stroke();

  octx.strokeStyle = "#5c686e";
  octx.lineWidth = 3;
  octx.beginPath();
  octx.moveTo(padX * 0.45, padY * 1.1);
  octx.quadraticCurveTo(W * 0.5, padY * 0.22, W - padX * 0.45, padY * 1.1);
  octx.stroke();

  // Overhead cyan light bar
  octx.fillStyle = "#27d7e6";
  octx.fillRect(W * 0.5 - 34, padY * 0.34, 68, 7);
  octx.restore();

  // Outer metallic arena casing
  const frameGrad = octx.createLinearGradient(0, padY - 14, 0, H - padY + 14);
  frameGrad.addColorStop(0, "#4b555a");
  frameGrad.addColorStop(0.5, "#2b3236");
  frameGrad.addColorStop(1, "#1b2124");
  octx.fillStyle = frameGrad;
  rr(padX - 14, padY - 14, aw + 28, ah + 28, 22);
  octx.fill();

  // Glossy ice-steel arena floor
  const floorGrad = octx.createLinearGradient(0, padY, 0, padY + ah);
  floorGrad.addColorStop(0, "#b8cbd0");
  floorGrad.addColorStop(0.45, "#9ab2b8");
  floorGrad.addColorStop(1, "#728b93");
  octx.fillStyle = floorGrad;
  rr(padX, padY, aw, ah, 14);
  octx.fill();

  // Subtle floor reflection sheen
  const sheen = octx.createRadialGradient(W * 0.5, padY + ah * 0.42, 20, W * 0.5, padY + ah * 0.42, Math.max(aw, ah) * 0.55);
  sheen.addColorStop(0, "rgba(235, 252, 255, 0.36)");
  sheen.addColorStop(1, "rgba(20, 42, 52, 0.14)");
  octx.fillStyle = sheen;
  rr(padX, padY, aw, ah, 14);
  octx.fill();

  // Glowing cyan LED rim tiles along top, bottom, left, right borders
  const segCount = Math.max(10, Math.round(aw / 38));
  const segW = (aw - 36) / segCount;
  const drawRimStrip = (x0, y0, dx, dy, len, thick, horiz) => {
    for(let i = 0; i < len; i++){
      const sx = x0 + i * dx;
      const sy = y0 + i * dy;
      octx.fillStyle = "#12181c";
      octx.fillRect(sx, sy, horiz ? segW * 0.72 : thick, horiz ? thick : segW * 0.72);
      octx.fillStyle = (i % 4 === 0) ? "#8ff6ff" : "#26d0e0";
      octx.fillRect(sx + 1.5, sy + 1.5, horiz ? Math.max(2, segW * 0.72 - 3) : Math.max(2, thick - 3), horiz ? Math.max(2, thick - 3) : Math.max(2, segW * 0.72 - 3));
    }
  };
  drawRimStrip(padX + 20, padY - 10, segW, 0, segCount, 7, true);
  drawRimStrip(padX + 20, padY + ah + 3, segW, 0, segCount, 7, true);
  const vSegCount = Math.max(6, Math.round(ah / 42));
  const vSegH = (ah - 36) / vSegCount;
  for(let i = 0; i < vSegCount; i++){
    const vy = padY + 20 + i * vSegH;
    octx.fillStyle = "#12181c";
    octx.fillRect(padX - 10, vy, 7, vSegH * 0.72);
    octx.fillRect(padX + aw + 3, vy, 7, vSegH * 0.72);
    octx.fillStyle = (i % 3 === 0) ? "#8ff6ff" : "#26d0e0";
    octx.fillRect(padX - 8.5, vy + 1.5, 4, Math.max(2, vSegH * 0.72 - 3));
    octx.fillRect(padX + aw + 4.5, vy + 1.5, 4, Math.max(2, vSegH * 0.72 - 3));
  }

  // Four corner directional chevrons pointing inward
  const drawChevron = (cx, cy, angle) => {
    octx.save();
    octx.translate(cx, cy);
    octx.rotate(angle);
    octx.fillStyle = "rgba(12, 18, 22, 0.78)";
    for(let k = 0; k < 3; k++){
      const ox = k * 9 - 9;
      octx.beginPath();
      octx.moveTo(ox - 6, -9);
      octx.lineTo(ox + 5, 0);
      octx.lineTo(ox - 6, 9);
      octx.lineTo(ox - 1, 0);
      octx.closePath();
      octx.fill();
    }
    octx.restore();
  };
  drawChevron(padX + 46, padY + 42, Math.PI * 0.25);
  drawChevron(padX + aw - 46, padY + 42, Math.PI * 0.75);
  drawChevron(padX + 46, padY + ah - 42, -Math.PI * 0.25);
  drawChevron(padX + aw - 46, padY + ah - 42, -Math.PI * 0.75);

  // Four corner turbo pods matching the reference frame
  const podR = Math.max(24, Math.round(Math.min(W, H) * 0.068));
  const corners = [
    [padX - 6, padY - 6],
    [W - padX + 6, padY - 6],
    [padX - 6, H - padY + 6],
    [W - padX + 6, H - padY + 6],
  ];
  for(const [px, py] of corners){
    octx.save();
    octx.beginPath();
    octx.arc(px, py, podR, 0, Math.PI * 2);
    octx.fillStyle = "#2b3237";
    octx.fill();
    octx.lineWidth = 3;
    octx.strokeStyle = "#5b676e";
    octx.stroke();

    octx.beginPath();
    octx.arc(px, py, podR * 0.62, 0, Math.PI * 2);
    octx.fillStyle = "#11161a";
    octx.fill();
    octx.lineWidth = 2;
    octx.strokeStyle = "#28d2e2";
    octx.stroke();
    octx.restore();
  }

  _cbArenaCache.key = key;
  _cbArenaCache.canvas = off;
  return off;
}

function renderCrashBash(s){
  const W = s.arena_w || 800, H = s.arena_h || 600;
  const teamKey = s.team_mode ? "team" : "solo";
  const cached = _cbBuildArenaCache(W, H, teamKey);
  ctx.drawImage(cached, 0, 0, W, H);

  // Team mode wall accents
  if(s.team_mode && s.teams){
    const TEAM_COLORS = {A:"#E05050", B:"#5080E0"};
    for(const [tid] of Object.entries(s.teams)){
      const tc = TEAM_COLORS[tid] || "#888";
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = tc;
      const stripe = 6;
      if(tid === "A"){
        ctx.fillRect(0, 0, W, stripe);
        ctx.fillRect(0, 0, stripe, H);
      } else {
        ctx.fillRect(0, H - stripe, W, stripe);
        ctx.fillRect(W - stripe, 0, stripe, H);
      }
      ctx.restore();
    }
  }

  // Goal zones styled as glowing energy strips
  for(const [, g] of Object.entries(s.goals || {})){
    const [gx, gy, gw, gh] = g.rect;
    ctx.save();
    ctx.fillStyle = (g.color || "#26d0e0") + "38";
    rr(gx, gy, gw, gh, 6);
    ctx.fill();
    ctx.strokeStyle = g.color || "#26d0e0";
    ctx.lineWidth = 2.5;
    rr(gx, gy, gw, gh, 6);
    ctx.stroke();
    ctx.restore();
  }

  // Players / bumpers
  const compactHud = W < 540;
  for(const [pid, p] of Object.entries(s.players || {})){
    const pw = p.w || p.size;
    const ph = p.h || p.size;
    const cx = p.x + pw / 2;
    const cy = p.y + ph / 2;

    ctx.save();
    ctx.globalAlpha = p.eliminated ? 0.24 : 1;

    // Metallic pod shell
    ctx.fillStyle = "#22292e";
    rr(p.x - 2, p.y - 2, pw + 4, ph + 4, 9);
    ctx.fill();

    // Player color core
    ctx.fillStyle = p.color;
    rr(p.x, p.y, pw, ph, 7);
    ctx.fill();

    if(p.skin && p.skin !== "classic" && !p.eliminated){
      drawSkinCharacter(p.skin, p.color, cx, cy + 5, compactHud ? 0.46 : 0.56, {
        tick: S.lastState?.tick || 0,
        facing: p.side === "right" ? "left" : "right",
        showSpring: false,
      });
    }

    if(pid === S.playerId){
      ctx.strokeStyle = "#8ff6ff";
      ctx.lineWidth = 2.5;
      rr(p.x - 1, p.y - 1, pw + 2, ph + 2, 8);
      ctx.stroke();
    }

    drawPlayerLabel(p);

    // Score / OUT badge in amber-gold like the reference HUD pods
    const scoreVal = p.eliminated ? "OUT" : p.score;
    const gap = compactHud ? 12 : 14;
    ctx.font = `900 ${compactHud ? 11 : 13}px 'Arial Black', Impact, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#181204";
    const drawBadge = (bx, by) => {
      ctx.strokeText(String(scoreVal), bx, by);
      ctx.fillStyle = p.eliminated ? "#ff6b6b" : "#ffbe2e";
      ctx.fillText(String(scoreVal), bx, by);
    };
    if(p.side === "top") drawBadge(cx, Math.max(12, p.y - gap));
    else if(p.side === "bottom") drawBadge(cx, Math.min(H - 12, p.y + ph + gap));
    else if(p.side === "left") drawBadge(Math.max(18, p.x - gap - 6), cy);
    else drawBadge(Math.min(W - 18, p.x + pw + gap + 6), cy);

    ctx.restore();
  }

  // Balls with subtle specular highlight
  for(const b of s.balls || []){
    const cx = b.x + b.size / 2, cy = b.y + b.size / 2, r = b.size / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy + 2, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.fill();

    const grad = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.55, "#d8e6ea");
    grad.addColorStop(1, "#6f8892");
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#223038";
    ctx.stroke();
    ctx.restore();
  }
}

// ═══════════════════════════════════════════════════════════ TNT BATTLE (JUNGLE BASH STYLE)
function _tntDrawJungleArena(W, H){
  // Outer jungle foliage base
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, "#1f3d18");
  bgGrad.addColorStop(0.2, "#2f5f1e");
  bgGrad.addColorStop(1, "#264d16");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Upper temple back wall
  const wallGrad = ctx.createLinearGradient(0, 0, 0, 128);
  wallGrad.addColorStop(0, "#4c544f");
  wallGrad.addColorStop(1, "#6b736c");
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, W, 124);

  // Wall stone seams
  ctx.strokeStyle = "rgba(25,30,26,0.45)";
  ctx.lineWidth = 2;
  for(let x = 0; x < W; x += 68){
    ctx.strokeRect(x, 0, 68, 56);
    ctx.strokeRect(x - 24, 56, 68, 68);
  }

  // Central temple doorway & stone stairs (matching IMG_7038.jpeg)
  const doorW = 112, doorX = W/2 - doorW/2;
  ctx.fillStyle = "#181a19";
  ctx.fillRect(doorX + 16, 0, doorW - 32, 72);
  ctx.strokeStyle = "#8a918a";
  ctx.lineWidth = 5;
  ctx.strokeRect(doorX + 14, 0, doorW - 28, 72);
  // Temple steps descending into grass
  for(let i = 0; i < 5; i++){
    const sy = 70 + i * 10;
    const sw = doorW + i * 8;
    ctx.fillStyle = i % 2 === 0 ? "#8e928c" : "#6f746f";
    ctx.fillRect(W/2 - sw/2, sy, sw, 10);
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(W/2 - sw/2, sy, sw, 10);
  }

  // Lush green grassy bank surrounding the dirt pit
  const grassGrad = ctx.createRadialGradient(W/2, H/2 + 20, 180, W/2, H/2 + 20, 480);
  grassGrad.addColorStop(0, "#5ea829");
  grassGrad.addColorStop(0.65, "#42851f");
  grassGrad.addColorStop(1, "#2a5713");
  ctx.fillStyle = grassGrad;
  rr(18, 92, W - 36, H - 104, 48);
  ctx.fill();

  // Warm sandy dirt arena floor (matching Jungle Bash)
  const padX = 68, padTop = 124, padBot = 46;
  const dw = W - padX*2, dh = H - padTop - padBot;

  // Darker shaded dirt border
  ctx.fillStyle = "#6e4728";
  rr(padX - 10, padTop - 8, dw + 20, dh + 16, 36);
  ctx.fill();

  // Main warm dirt fill
  const dirtGrad = ctx.createRadialGradient(W/2, padTop + dh*0.54, 40, W/2, padTop + dh*0.5, dw*0.62);
  dirtGrad.addColorStop(0, "#cb874c");
  dirtGrad.addColorStop(0.55, "#b37039");
  dirtGrad.addColorStop(1, "#855029");
  ctx.fillStyle = dirtGrad;
  rr(padX, padTop, dw, dh, 30);
  ctx.fill();

  // Sunlit patch inside the sandy arena
  ctx.fillStyle = "rgba(255, 205, 130, 0.22)";
  ctx.beginPath();
  ctx.ellipse(W/2 - 20, padTop + dh*0.56, dw*0.36, dh*0.30, -0.06, 0, Math.PI*2);
  ctx.fill();

  // Jagged grass tufts overlapping the dirt pit rim
  ctx.fillStyle = "#5aa428";
  for(let i = 0; i < 16; i++){
    const tx = padX + 22 + i * ((dw - 44) / 15);
    ctx.beginPath();
    ctx.moveTo(tx - 10, padTop - 4);
    ctx.lineTo(tx, padTop + 10);
    ctx.lineTo(tx + 10, padTop - 4);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tx - 10, padTop + dh + 4);
    ctx.lineTo(tx, padTop + dh - 10);
    ctx.lineTo(tx + 10, padTop + dh + 4);
    ctx.fill();
  }

  // Carved Aztec/Mayan stone ruin blocks on right & left edges
  const drawRuinBlock = (bx, by, bw, bh) => {
    ctx.fillStyle = "#5d625e";
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = "#878d86";
    ctx.fillRect(bx, by, bw, 8);
    ctx.strokeStyle = "#2b302b";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);
    ctx.strokeStyle = "#3f4440";
    ctx.strokeRect(bx + 7, by + 11, bw - 14, bh - 18);
  };
  drawRuinBlock(8, 136, 48, 48);
  drawRuinBlock(W - 58, 132, 50, 50);
  drawRuinBlock(W - 56, 192, 46, 46);
  drawRuinBlock(W - 122, H - 52, 62, 42);
  drawRuinBlock(18, H - 46, 52, 36);

  // Tropical pinkish-red & green ferns around perimeter
  const drawFern = (fx, fy, ang, len, col) => {
    ctx.save();
    ctx.translate(fx, fy);
    ctx.rotate(ang);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len*0.45, -len*0.26, len, 0);
    ctx.quadraticCurveTo(len*0.45, len*0.26, 0, 0);
    ctx.fill();
    ctx.restore();
  };
  drawFern(46, 118, -0.6, 42, "#9c4b5d");
  drawFern(54, 120, -1.2, 36, "#b56173");
  drawFern(W - 60, 122, -2.5, 44, "#9c4b5d");
  drawFern(W - 66, 118, -1.9, 36, "#58a836");
  drawFern(28, H - 30, -0.5, 44, "#54aa32");
  drawFern(W - 34, H - 28, -2.6, 46, "#62b93e");

  // Subtle rounded inner boundary so players clearly feel the playable wall
  ctx.strokeStyle = "rgba(62, 38, 18, 0.45)";
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, W - 16, H - 16);
}

function _tntDrawCrate(x, y, sz, rotDeg){
  ctx.save();
  ctx.translate(x + sz/2, y + sz/2);
  if(rotDeg) ctx.rotate(rotDeg * Math.PI / 180);
  const hs = sz / 2;

  // 3D crimson TNT base
  ctx.fillStyle = "#8a1515";
  rr(-hs, -hs + 2, sz, sz - 1, 4);
  ctx.fill();

  // Bright red front face
  const cg = ctx.createLinearGradient(0, -hs, 0, hs);
  cg.addColorStop(0, "#eb362a");
  cg.addColorStop(1, "#b81d18");
  ctx.fillStyle = cg;
  rr(-hs, -hs, sz, sz - 3, 4);
  ctx.fill();

  // Dark wood border & cross slats
  ctx.strokeStyle = "#4d0b0b";
  ctx.lineWidth = 2;
  rr(-hs + 1, -hs + 1, sz - 2, sz - 5, 3);
  ctx.stroke();

  ctx.strokeStyle = "rgba(255,210,120,0.5)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(-hs + 5, -hs + 5, sz - 10, sz - 13);

  // Bold yellow 'TNT' text (matches iconic Crash Bash crate)
  ctx.font = `900 ${Math.max(8, Math.round(sz * 0.34))}px 'Arial Black', Impact, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "#360707";
  ctx.strokeText("TNT", 0, -1);
  ctx.fillStyle = "#ffe042";
  ctx.fillText("TNT", 0, -1);

  ctx.restore();
}

function _tntDrawWumpa(x, y, sz, tick){
  const cx = x + sz/2, cy = y + sz/2;
  const bob = Math.sin(tick * 0.08 + x * 0.05) * 2;
  // Soft shadow
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.ellipse(cx, y + sz + 1, sz*0.42, sz*0.18, 0, 0, Math.PI*2);
  ctx.fill();

  // Wumpa fruit body
  const fg = ctx.createRadialGradient(cx - 3, cy - 3 + bob, 2, cx, cy + bob, sz*0.52);
  fg.addColorStop(0, "#ffe44d");
  fg.addColorStop(0.45, "#ff7b1c");
  fg.addColorStop(1, "#c92519");
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(cx, cy + bob, sz * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#5c1708";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Green leaf on top
  ctx.fillStyle = "#3db83d";
  ctx.beginPath();
  ctx.ellipse(cx + 3, cy - sz*0.45 + bob, 5, 3, -0.5, 0, Math.PI * 2);
  ctx.fill();
}

function _tntDrawHudTop(s, W){
  // Top-center orange outlined timer (matching IMG_7038.jpeg)
  const timerStr = s.timer_display || "01:30";
  const urgent = (s.time_remaining !== undefined ? s.time_remaining : 90) <= 10;
  ctx.save();
  ctx.font = "900 34px 'Arial Black', Impact, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#3a1400";
  ctx.strokeText(timerStr, W/2, 34);
  ctx.fillStyle = urgent && Math.floor((s.tick || 0) / 12) % 2 === 0 ? "#ff3b30" : "#ff8b14";
  ctx.fillText(timerStr, W/2, 34);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffd95a";
  ctx.strokeText(timerStr, W/2, 34);
  ctx.restore();

  // Corner portrait badges with green/red HP bar and '+' icon
  const players = Object.values(s.players || {}).sort((a, b) => (a.number || 1) - (b.number || 1));
  const slots = [
    { x: 90,  y: 34 },
    { x: 224, y: 34 },
    { x: W - 224, y: 34 },
    { x: W - 90,  y: 34 },
  ];

  players.forEach((p, i) => {
    const pos = slots[i] || slots[0];
    const hpFrac = Math.max(0, Math.min(1, (p.hp || 0) / (p.max_hp || 100)));
    ctx.save();
    ctx.globalAlpha = p.eliminated ? 0.38 : 1;

    // Mini portrait disc
    ctx.fillStyle = p.color || "#888";
    ctx.strokeStyle = "#1b1414";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y - 6, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const nm = (typeof playerName === "function" ? playerName(p) : (p.name || `P${p.number}`)).slice(0, 2).toUpperCase();
    ctx.font = "900 11px Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2;
    ctx.strokeText(nm, pos.x, pos.y - 6);
    ctx.fillText(nm, pos.x, pos.y - 6);

    // HP Bar matching IMG_7038.jpeg (red empty, bright green filled, '+' cross on left)
    const bw = 78, bh = 11, bx = pos.x - bw/2 + 6, by = pos.y + 15;
    ctx.fillStyle = "#7a1414";
    rr(bx, by, bw, bh, 3);
    ctx.fill();
    if(hpFrac > 0){
      ctx.fillStyle = "#52d12c";
      rr(bx, by, bw * hpFrac, bh, 3);
      ctx.fill();
    }
    ctx.strokeStyle = "#d9f5c6";
    ctx.lineWidth = 1.5;
    rr(bx, by, bw, bh, 3);
    ctx.stroke();

    // Cute green '+' cross badge on the left edge of the HP bar
    const px = bx - 8, py = by + bh/2;
    ctx.fillStyle = "#b8f28a";
    ctx.strokeStyle = "#1d3d0d";
    ctx.lineWidth = 1.5;
    ctx.fillRect(px - 2.5, py - 6.5, 5, 13);
    ctx.fillRect(px - 6.5, py - 2.5, 13, 5);
    ctx.restore();
  });
}

function renderTntBattle(s){
  const W=s.arena_w, H=s.arena_h;
  const tick = S.lastState?.tick || s.tick || 0;

  // 1. Crash Bash Jungle Bash sandy arena & temple border
  _tntDrawJungleArena(W, H);

  // 2. Pickup TNT crates with shadows
  for(const c of s.pickup_crates||[]){
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.beginPath();
    ctx.ellipse(c.x + c.size/2, c.y + c.size - 1, c.size*0.52, c.size*0.2, 0, 0, Math.PI*2);
    ctx.fill();
    _tntDrawCrate(c.x, c.y, c.size, 0);
    const glow = Math.abs(Math.sin(tick * 0.06)) * 0.22 + 0.05;
    ctx.beginPath(); ctx.arc(c.x+c.size/2, c.y+c.size/2, c.size/2 + 4, 0, Math.PI*2);
    ctx.fillStyle = `rgba(255,140,40,${glow})`; ctx.fill();
  }

  // 3. Health fruits styled as Wumpa fruit
  for(const f of s.health_fruits||[]){
    const pulse = Math.abs(Math.sin(tick * 0.07)) * 0.22 + 0.08;
    ctx.beginPath(); ctx.arc(f.x+f.size/2, f.y+f.size/2, f.size/2+5, 0, Math.PI*2);
    ctx.fillStyle = `rgba(255,210,70,${pulse})`; ctx.fill();
    _tntDrawWumpa(f.x, f.y, f.size, tick);
  }

  // ── 500 lbs weight (arena pickup) ──────────────────────────────────
  if(s.weight){
    const wt = s.weight;
    const wx = wt.x, wy = wt.y, ws = wt.size;
    const wcx = wx + ws/2, wcy = wy + ws/2;
    const pulse = Math.abs(Math.sin(tick * 0.06)) * 0.35 + 0.15;
    const grad = ctx.createRadialGradient(wcx, wcy, 0, wcx, wcy, ws);
    grad.addColorStop(0, `rgba(255,60,60,${pulse})`);
    grad.addColorStop(1, "rgba(255,60,60,0)");
    ctx.beginPath(); ctx.arc(wcx, wcy, ws, 0, Math.PI*2);
    ctx.fillStyle = grad; ctx.fill();
    if(_weightImg.complete && _weightImg.naturalWidth){
      ctx.drawImage(_weightImg, wx, wy, ws, ws);
    } else {
      ctx.fillStyle="#666"; ctx.fillRect(wx, wy, ws, ws);
    }
    const bounce = Math.sin(tick * 0.1) * 3;
    ctx.font = "bold 14px sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.fillText("⚠️", wcx, wy - 6 + bounce);
  }

  // 4. Thrown spinning TNT crates
  for(const tc of s.thrown_crates||[]){
    _tntDrawCrate(tc.x, tc.y, tc.size, tc.rotation || 0);
  }

  // 5. Explosions
  for(const ex of s.explosions||[]){
    const r = ex.radius*(1-ex.frac);
    if(r<=0) continue;
    for(let i=2;i>=0;i--){
      const gr=r+i*10;
      const grd=ctx.createRadialGradient(ex.x,ex.y,0,ex.x,ex.y,gr);
      grd.addColorStop(0,`rgba(255,220,70,${ex.frac/(i+1)})`);
      grd.addColorStop(.5,`rgba(255,100,20,${ex.frac/(i+2)})`);
      grd.addColorStop(1,"rgba(200,50,0,0)");
      ctx.beginPath(); ctx.arc(ex.x,ex.y,gr,0,Math.PI*2);
      ctx.fillStyle=grd; ctx.fill();
    }
  }

  // 6. Players (depth-sorted by y so overlapping characters stack nicely)
  const entries = Object.entries(s.players || {}).sort((a,b)=>a[1].y - b[1].y);
  for(const[pid,p] of entries){
    const jumpZ = p.jump_z || 0;
    const liftY = jumpZ;
    const drawY = p.y + liftY;

    // Ground shadow under every living player
    if(!p.eliminated){
      const heightFrac = Math.min(1, Math.abs(liftY) / 60);
      const shadowRx = (p.size / 2) * (1 - heightFrac * 0.45);
      const shadowA  = 0.34 * (1 - heightFrac * 0.55);
      ctx.save();
      ctx.globalAlpha = shadowA;
      ctx.beginPath();
      ctx.ellipse(p.x + p.size/2, p.y + p.size - 2, shadowRx, shadowRx * 0.36, 0, 0, Math.PI*2);
      ctx.fillStyle = "#000";
      ctx.fill();
      ctx.restore();
    }

    ctx.globalAlpha = p.eliminated ? 0.18 : 1;
    if(p.skin && p.skin !== "classic"){
      drawSkinCharacter(p.skin, p.color, p.x + p.size/2, drawY + p.size - 8, 0.96, {
        tick, facing: "right", stunned: p.stunned, showSpring: false,
      });
    } else {
      ctx.fillStyle=p.color; rr(p.x, drawY, p.size, p.size, 6); ctx.fill();
    }

    if(pid===S.playerId && (!p.skin || p.skin === "classic")){
      ctx.strokeStyle="#fff"; ctx.lineWidth=2.5; rr(p.x, drawY, p.size, p.size, 6); ctx.stroke();
    } else if(pid===S.playerId && !p.eliminated){
      // Crisp white ring beneath your own character so you stand out cleanly
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(p.x + p.size/2, p.y + p.size - 2, p.size*0.54, p.size*0.2, 0, 0, Math.PI*2);
      ctx.stroke();
      ctx.restore();
    }

    // Team mode: glowing aura around teammates
    if(s.team_mode && s.player_team && pid !== S.playerId){
      const myTeam    = s.player_team[S.playerId];
      const theirTeam = s.player_team[pid];
      if(myTeam && myTeam === theirTeam && !p.eliminated){
        ctx.save();
        ctx.strokeStyle = "#50ff90";
        ctx.lineWidth   = 2.5;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.ellipse(p.x + p.size/2, p.y + p.size - 2, p.size*0.62, p.size*0.24, 0, 0, Math.PI*2);
        ctx.stroke();
        ctx.restore();
      }
    }

    if(!p.eliminated){
      const hpW=p.size*(p.hp/p.max_hp);
      const hpc=p.hp>60?"#52d12c":p.hp>25?"#f2c94c":"#eb362a";
      ctx.fillStyle="#5e1111"; ctx.fillRect(p.x, drawY-10, p.size, 6);
      ctx.fillStyle=hpc;       ctx.fillRect(p.x, drawY-10, hpW, 6);
      ctx.strokeStyle="#1b1414"; ctx.lineWidth=1; ctx.strokeRect(p.x, drawY-10, p.size, 6);

      // Held crimson TNT crate raised overhead!
      if(p.held_crate){ _tntDrawCrate(p.x + p.size/2 - 10, drawY - 30, 20, 0); }
      if(!p.held_crate && p.melee_ready){
        ctx.font="11px sans-serif"; ctx.textAlign="center";
        ctx.globalAlpha=0.8;
        ctx.fillText("👊", p.x+p.size/2, drawY-26);
        ctx.globalAlpha=1;
      }

      // ── 500 lbs weight above head ──────────────────────────────
      if(p.has_weight){
        const HOLD  = 600;
        const timer = p.weight_timer || 0;
        const frac  = timer / HOLD;
        const maxDrop = 76;
        const dropY   = drawY - 16 - maxDrop * (1 - frac);
        const pcx     = p.x + p.size / 2;
        const ws      = 32;
        const shadowR  = 14 + (1 - frac) * 10;
        const shadowA  = 0.15 + (1 - frac) * 0.35;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(pcx, drawY + p.size - 4, shadowR, shadowR * 0.4, 0, 0, Math.PI*2);
        ctx.fillStyle = `rgba(0,0,0,${shadowA})`;
        ctx.fill();
        ctx.restore();
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = `rgba(255,80,80,${0.3 + (1-frac)*0.5})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pcx, dropY + ws);
        ctx.lineTo(pcx, drawY - 14);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        ctx.save();
        let shakeX = 0;
        if(frac < 0.2){ shakeX = (Math.random()-0.5) * (1 - frac/0.2) * 5; }
        if(_weightImg.complete && _weightImg.naturalWidth){
          ctx.drawImage(_weightImg, pcx - ws/2 + shakeX, dropY, ws, ws);
        } else {
          ctx.fillStyle="#666";
          ctx.fillRect(pcx - ws/2 + shakeX, dropY, ws, ws);
        }
        ctx.restore();
        const arcFrac = timer / HOLD;
        const startA  = -Math.PI / 2;
        const endA    = startA + Math.PI * 2 * arcFrac;
        const ringR   = p.size / 2 + 7;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pcx, drawY + p.size/2, ringR, 0, Math.PI*2);
        ctx.strokeStyle = "rgba(80,80,80,0.5)";
        ctx.lineWidth = 3; ctx.stroke();
        ctx.beginPath();
        ctx.arc(pcx, drawY + p.size/2, ringR, startA, endA);
        ctx.strokeStyle = `rgb(255,${Math.round(200 * frac)},0)`;
        ctx.lineWidth = 3; ctx.stroke();
        ctx.restore();
        const secsLeft = Math.ceil(timer / 60);
        ctx.save();
        ctx.font = `bold 11px sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "bottom";
        ctx.fillStyle = frac < 0.3 ? "#ff4444" : "#ffcc00";
        ctx.fillText(`${secsLeft}s`, pcx, drawY - 16);
        ctx.restore();
      }
    }
    ctx.globalAlpha=1;
    drawPlayerLabel(p, drawY);
  }

  for(const ev of s.hit_events||[]){
    if(!ev.melee) continue;
    ctx.font="bold 20px sans-serif"; ctx.textAlign="center";
    ctx.fillText("💥",ev.x, ev.y-8);
  }

  // 7. Top Crash Bash HUD (timer + portraits + green/red HP bars)
  _tntDrawHudTop(s, W);
}

function updateHud(s){
  const ps = applyPersonalKit(s);

  if(s.team_mode && s.teams){
    // Team mode HUD: group players by team with a coloured bracket
    const TEAM_COLORS = {A:"#E05050", B:"#5080E0"};
    let html = "";
    for(const [tid, team] of Object.entries(s.teams)){
      const tc = TEAM_COLORS[tid] || team.color || "#888";
      const label = tid === "A" ? "🔴" : "🔵";
      // Shared score for crash_bash (team pool) or HP sum for tnt
      let teamScore = "";
      if((s.game_type === "crash_bash" || s.game_type === "pogo_painter") && team.score !== undefined){
        teamScore = `<span class="hud-score" style="color:${tc}">${team.score}pts</span>`;
      }
      const memberHtml = (team.member_ids || []).map(pid => {
        const p    = ps.players[pid]; if(!p) return "";
        const val  = (s.game_type === "crash_bash" || s.game_type === "pogo_painter") ? p.score : p.hp + " HP";
        const elim = p.eliminated ? " hud-elim" : "";
        const bot  = p.is_bot ? `<span class="hud-bot">BOT</span>` : "";
        const name = playerName(p);
        return `<div class="hud-player${elim}">
          <div class="hud-color" style="background:${p.color}"></div>
          <span>${name}${bot}</span>
          <span class="hud-score">${p.eliminated ? "OUT" : val}</span>
        </div>`;
      }).join("");
      html += `<div style="display:flex;align-items:center;gap:4px;
                    border-left:3px solid ${tc};padding-left:6px;margin-right:6px">
        <span style="font-size:.75rem;color:${tc};font-weight:800;margin-right:2px">${label}</span>
        ${memberHtml}${teamScore}
      </div>`;
    }
    document.getElementById("hudPlayers").innerHTML = html;
  } else {
    document.getElementById("hudPlayers").innerHTML =
      Object.values(ps.players).map(p=>{
        const val  = (s.game_type==="crash_bash" || s.game_type==="pogo_painter") ? p.score : p.hp+" HP";
        const elim = p.eliminated?" hud-elim":"";
        const bot  = p.is_bot===true ? `<span class="hud-bot">BOT</span>` : "";
        const name = playerName(p);
        return `<div class="hud-player${elim}">
          <div class="hud-color" style="background:${p.color}"></div>
          <span class="hud-name">${name}${bot}</span>
          <span class="hud-score">${p.eliminated?"OUT":val}</span>
        </div>`;
      }).join("");
  }
}


function _speakTieVoice(s){
  try{
    if(!s || !s.game_over) return;
    const isTie = (s.winner === null || s.winner === undefined) &&
                  (s.game_type === "pogo_painter" || s.game_type === "ice_battle");
    if(!isTie) return;
    if(typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance("Tie!");
    utter.rate = 1.0;
    utter.pitch = 1.05;
    utter.volume = 1.0;
    window.speechSynthesis.speak(utter);
  }catch(_){}
}

function showGameOver(s){
  const ps = applyPersonalKit(s);
  const winP   = s.winner && ps.players[s.winner];
  const isHost = S.playerId === S.hostId;

  // Winner announcement — use server-provided winner_display if present
  let winnerText;
  if(s.winner_display){
    winnerText = `🎉 ${s.winner_display}`;
  } else if(winP){
    winnerText = `🎉 ${playerName(winP)} wins!`;
  } else {
    winnerText = "Draw";
  }
  document.getElementById("winnerName").textContent = winnerText;
  _speakTieVoice(s);

  // Score table — in team mode show team grouping
  let rows = "";
  if(s.team_mode && s.teams){
    const TEAM_COLORS = {A:"#E05050", B:"#5080E0"};
    for(const [tid, team] of Object.entries(s.teams)){
      const tc    = TEAM_COLORS[tid] || team.color || "#888";
      const label = tid === "A" ? "🔴" : "🔵";
      const tScore = (s.game_type === "pogo_painter" && team.score !== undefined) ? ` — ${team.score} pts` : "";
      rows += `<tr><td colspan="3" style="font-weight:700;color:${tc};padding-top:8px">${label} Team ${tid}${tScore}</td></tr>`;
      for(const pid of (team.member_ids || [])){
        const p   = ps.players[pid];
        if(!p) continue;
        const val = (s.game_type === "crash_bash" || s.game_type === "pogo_painter") ? `${p.score} pts` : `${p.hp} HP`;
        const you = pid === S.playerId ? " (you)" : "";
        const bot = p.is_bot ? " 🤖" : "";
        rows += `<tr>
          <td style="color:${p.color}">●</td>
          <td style="color:${p.color}">${playerName(p)}${bot}${you}</td>
          <td style="text-align:right;font-weight:700">${val}</td>
        </tr>`;
      }
    }
  } else {
    rows = Object.values(ps.players)
      .sort((a,b)=> (s.game_type==="crash_bash" || s.game_type==="pogo_painter") ? b.score-a.score : b.hp-a.hp)
      .map((p,i)=>{
        const medal=["\uD83E\uDD47","\uD83E\uDD48","\uD83E\uDD49",""][i]||"";
        const val  = (s.game_type==="crash_bash" || s.game_type==="pogo_painter") ? `${p.score} pts` : `${p.hp} HP`;
        const you  = p.player_id===S.playerId?" (you)":"";
        const bot  = p.is_bot?" 🤖":"";
        return `<tr>
          <td>${medal}</td>
          <td style="color:${p.color}">${playerName(p)}${bot}${you}</td>
          <td style="text-align:right;font-weight:700">${val}</td>
        </tr>`;
      }).join("");
  }
  document.getElementById("scoreTable").innerHTML = rows;

  const actions = document.getElementById("rematchActions");
  if(isHost && S.roomId){
    actions.innerHTML = `
      <button class="btn btn-primary" onclick="hostRematch()">🔄 Play Again</button>
      <button class="btn btn-secondary" onclick="goLobby()">Lobby</button>`;
  } else if(S.roomId){
    actions.innerHTML = `
      <div class="rematch-waiting">Waiting for host to start a rematch…</div>
      <button class="btn btn-secondary" onclick="goLobby()">Leave</button>`;
  } else {
    actions.innerHTML = `
      <button class="btn btn-primary" onclick="goLobby()">Lobby</button>`;
  }

  document.getElementById("gameOverlay").classList.add("show");
  _speakGameOver(s);
}

async function hostRematch(){
  if(!S.roomId) return;
  const btn = document.querySelector("#rematchActions .btn-primary");
  if(btn){ btn.disabled = true; btn.textContent = "Starting…"; }

  try{
    const res = await fetch(`/api/rooms/${S.roomId}/rematch`,{
      method:"POST",
      headers:{"X-Player-Id": S.playerId},
    });
    if(!res.ok){
      const d = await res.json();
      throw new Error(d.detail || "Could not start rematch");
    }
  }catch(e){
    alert(e.message);
    if(btn){ btn.disabled = false; btn.textContent = "🔄 Play Again"; }
  }
}

function playAgain(){
  goLobby();
}

function goLobby(){
  document.getElementById("gameOverlay").classList.remove("show");
  stopInputLoop();
  if(S.sse){ S.sse.close(); S.sse=null; }
  S.roomId=null; S.hostId=null; S.pidToName={};
  localStorage.removeItem("roomId");
  localStorage.removeItem("gameType");
  localStorage.removeItem("localMode");
  localStorage.removeItem("localHumanCount");
  resetReadyBtn();
  showScreen("lobbyScreen");
}

function leaveGame(){
  stopInputLoop();
  if(S.sse){ S.sse.close(); S.sse=null; }
  S.roomId=null; S.hostId=null;
  localStorage.removeItem("roomId");
  localStorage.removeItem("gameType");
  localStorage.removeItem("localMode");
  localStorage.removeItem("localHumanCount");
  document.getElementById("gameOverlay").classList.remove("show");
  resetReadyBtn();
  showScreen("lobbyScreen");
}

initSlots();
// Wire up team-mode checkbox so the preview panel shows/hides live
(function(){
  const chk  = document.getElementById("teamModeCheck");
  const prev = document.getElementById("teamPreview");
  if(chk && prev){
    chk.addEventListener("change", ()=>{
      prev.style.display = chk.checked ? "" : "none";
    });
  }
})();
const _savedColor = localStorage.getItem("playerColor") || COLOR_PALETTE[0];
S.selectedColor = _savedColor;
initColorPicker("createColorSwatches", "playerColor");
initColorPicker("joinColorSwatches",   "playerColor");
initSkinPicker("joinSkinPicker");

// ═══════════════════════════════════════════════════════════ RESUME SAVED GAME
// Rather than silently auto-rejoining on load (which could yank the player
// straight into a match before they're ready, or fail invisibly), show a
// "Continue Game" screen if localStorage remembers an active room, and only
// reconnect when the player explicitly taps it. This also means the actual
// fetch/EventSource/fullscreen-reentry all happen inside a real user-gesture
// click handler, which browsers are far happier about than code running on
// page load. Works the same for online rooms and local (split-screen) rooms.
function _resumeInfo(){
  const savedRoom = localStorage.getItem("roomId");
  if(!savedRoom) return null;
  return {
    roomId:     savedRoom,
    gameType:   localStorage.getItem("gameType") || "crash_bash",
    isLocal:    localStorage.getItem("localMode") === "1",
    humanCount: parseInt(localStorage.getItem("localHumanCount") || "1", 10),
  };
}

function _clearSavedRoom(){
  localStorage.removeItem("roomId");
  localStorage.removeItem("gameType");
  localStorage.removeItem("localMode");
  localStorage.removeItem("localHumanCount");
}

function _showResumeScreenIfAny(){
  const info = _resumeInfo();
  if(!info) return;
  document.getElementById("resumeIcon").textContent      = info.gameType==="tnt_battle" ? "💥" : info.gameType==="pogo_painter" ? "🎨" : info.gameType==="ice_battle" ? "🧊" : "⚽";
  document.getElementById("resumeGameLabel").textContent = info.gameType==="tnt_battle" ? "TNT Battle" : info.gameType==="pogo_painter" ? "Pogo Painter" : info.gameType==="ice_battle" ? "Ice Battle" : "Crash Bash";
  document.getElementById("resumeModeLabel").textContent = info.isLocal
    ? `Local match · ${info.humanCount} player${info.humanCount>1?"s":""} on this device`
    : "Online match";
  showScreen("resumeScreen");
}

async function resumeSavedGame(){
  const info = _resumeInfo();
  if(!info){ showScreen("modeScreen"); return; }

  const btn = document.getElementById("resumeContinueBtn");
  const errEl = document.getElementById("resumeError");
  errEl.textContent = "";
  btn.disabled = true;
  btn.textContent = "Connecting…";

  if(info.gameType) S.gameType = info.gameType;

  try{
    const res = await fetch(`/api/rooms/${info.roomId}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Player-Id": S.playerId },
      body: JSON.stringify({
        player_name: localStorage.getItem("playerName") || "Player",
        player_color: S.selectedColor || COLOR_PALETTE[0],
        player_skin:  S.selectedSkin  || getSelectedSkin(),
        player_id: S.playerId,
      }),
    });
    if(!res.ok){
      errEl.textContent = "That game is no longer available.";
      _clearSavedRoom();
      btn.disabled = false; btn.textContent = "▶ Continue Game";
      setTimeout(() => showScreen("modeScreen"), 1400);
      return;
    }
    const data = await res.json();

    if(data.status === "finished"){
      errEl.textContent = "That match already ended.";
      _clearSavedRoom();
      btn.disabled = false; btn.textContent = "▶ Continue Game";
      setTimeout(() => showScreen("modeScreen"), 1400);
      return;
    }

    S.roomId = info.roomId;
    if(data.host_id) S.hostId = data.host_id;
    if(data.slots) data.slots.forEach(sl => { if(sl.pid && sl.name) S.pidToName[sl.pid] = sl.name; });

    if(info.isLocal && info.humanCount > 1){
      const playerIds = [S.playerId];
      for(let i = 1; i < info.humanCount; i++){
        const pid = localStorage.getItem(`localPid_${i}`);
        if(pid) playerIds.push(pid);
      }
      LocalMode.resume(info.roomId, playerIds);
    }

    enterRoom(info.roomId, data.status === "playing");

    // Re-offer fullscreen on touch devices — this click IS the user gesture
    // the Fullscreen API requires, so it can actually succeed here (unlike
    // trying to trigger it automatically from page-load code).
    if(data.status === "playing" && window.matchMedia("(pointer:coarse)").matches && !_isFullscreen()){
      toggleFullscreen();
    }
  } catch(e){
    errEl.textContent = "Couldn't reach the server — check your connection.";
    btn.disabled = false;
    btn.textContent = "▶ Continue Game";
  }
}

function discardSavedGame(){
  const info = _resumeInfo();
  if(info && !info.isLocal){
    // Best-effort: tell the server we're leaving (only works pre-game-start;
    // ignored if the match is already playing/finished).
    fetch(`/api/rooms/${info.roomId}/leave`, {
      method: "POST",
      headers: { "X-Player-Id": S.playerId },
    }).catch(()=>{});
  }
  LocalMode.stop();
  _clearSavedRoom();
  showScreen("modeScreen");
}

_showResumeScreenIfAny();

// ═══════════════════════════════════════════════════════════════════════
//  app_additions.js
//
//  Append this block to the END of app.js (after the last line of the
//  existing file).  It adds:
//
//   1. Mode select  (chooseMode)
//   2. Local lobby  (local game-type selector, player count, bot count,
//                    per-player row rendering)
//   3. Controls.init() wiring + openOnlineKeyConfig()
//   4. LocalMode integration  (startLocalGame, stop on goLobby, etc.)
//   5. Patches to startInputLoop / stopInputLoop to delegate to LocalMode
//      when local mode is active.
//   6. goLobby() override that returns to modeScreen correctly.
//
//  ALSO: change the first screen shown at startup from "lobbyScreen"
//  to "modeScreen".  Find the lines at the bottom of app.js that call
//  showScreen("lobbyScreen") on init and replace them — or simply let
//  index.html start with modeScreen.active (already done in new index.html).
// ═══════════════════════════════════════════════════════════════════════

// ── Boot Controls ────────────────────────────────────────────────────
Controls.init();

// ── Mode Select ───────────────────────────────────────────────────────
function chooseMode(mode) {
  _cdVoice.unlock();
  if (mode === 'online') {
    showScreen('lobbyScreen');
  } else {
    showScreen('localLobbyScreen');
    renderLocalLobby();
  }
}

// ── Local Lobby State ─────────────────────────────────────────────────
let _localGameType  = 'crash_bash';
let _localHumans    = 2;
let _localBots      = 0;
let _localTeamMode  = false;

// Per-player name and color for local lobby (indexed 0-3)
const LOCAL_DEFAULT_COLORS = ["#DC5050", "#5050DC", "#50C864", "#DCDC50"];
let _localPlayerNames  = ["Player 1", "Player 2", "Player 3", "Player 4"];
let _localPlayerSkins  = [];
let _localPlayerColors = [...LOCAL_DEFAULT_COLORS];

// Load persisted local names/colors
(function _loadLocalProfiles() {
  try {
    const raw = localStorage.getItem("localPlayerProfiles");
    if (raw) {
      const saved = JSON.parse(raw);
      saved.forEach((p, i) => {
        if (p.name)  _localPlayerNames[i]  = p.name;
        if (p.color) _localPlayerColors[i] = p.color;
        if (p.skin)  _localPlayerSkins[i]  = p.skin;
      });
    }
  } catch(_) {}
})();

function _saveLocalProfiles() {
  const data = _localPlayerNames.map((name, i) => ({
    name,
    color: _localPlayerColors[i],
    skin:  _localPlayerSkins[i] || LOCAL_DEFAULT_SKINS[i % LOCAL_DEFAULT_SKINS.length],
  }));
  localStorage.setItem("localPlayerProfiles", JSON.stringify(data));
}

function localSelectGame(type, el) {
  _localGameType = type;
  document.querySelectorAll('#localLobbyScreen .game-card').forEach(c => c.classList.remove('sel'));
  el.classList.add('sel');
}

function setLocalHumanCount(n) {
  _localHumans = n;
  // Clamp bots so total <= 4
  const maxBots = Math.min(2, 4 - n);
  if (_localBots > maxBots) _localBots = maxBots;
  document.querySelectorAll('#localHumanCountRow .local-count-btn').forEach(b => {
    b.classList.toggle('active', parseInt(b.dataset.n) === n);
  });
  _syncLocalBotBtns();
  _syncLocalTeamMode();
  renderLocalLobby();
}

function setLocalBotCount(n) {
  // Ensure total stays <= 4
  const maxBots = Math.min(2, 4 - _localHumans);
  _localBots = Math.min(n, maxBots);
  _syncLocalBotBtns();
  _syncLocalTeamMode();
  renderLocalLobby();
}

function _syncLocalBotBtns() {
  const maxBots = Math.min(2, 4 - _localHumans);
  document.querySelectorAll('#localBotCountRow .local-count-btn').forEach(b => {
    const v = parseInt(b.dataset.n);
    b.disabled = (v > maxBots);
    b.style.opacity = (v > maxBots) ? '.3' : '';
    b.classList.toggle('active', v === _localBots);
  });
  const diffSec = document.getElementById('localBotDiffSection');
  if (diffSec) diffSec.style.display = _localBots > 0 ? '' : 'none';
}

function _syncLocalTeamMode() {
  const total = _localHumans + _localBots;
  const sec = document.getElementById('localTeamModeSection');
  if (!sec) return;
  sec.style.display = (total === 4) ? '' : 'none';
  if (total !== 4) _localTeamMode = false;
  const chk = document.getElementById('localTeamModeCheck');
  if (chk) chk.checked = _localTeamMode;
  _renderTeamBadges();
}

function toggleLocalTeamMode(checked) {
  _localTeamMode = checked;
  _renderTeamBadges();
}

function _renderTeamBadges() {
  // Show Team A / Team B badges on player rows when team mode is on
  const total = _localHumans + _localBots;
  if (!_localTeamMode || total !== 4) {
    document.querySelectorAll('.lpr-team-badge').forEach(el => el.textContent = '');
    return;
  }
  // Teams: slots 0,2 = Team A (Red); slots 1,3 = Team B (Blue)
  const labels = ['🔴 Team A', '🔵 Team B', '🔴 Team A', '🔵 Team B'];
  for (let i = 0; i < 4; i++) {
    const el = document.getElementById(`lpr_team_${i}`);
    if (el) el.textContent = i < _localHumans ? labels[i] : '';
  }
}

function renderLocalLobby() {
  Controls.setPlayerCount(_localHumans);
  const profiles = Controls.getProfiles();
  const grid = document.getElementById('localPlayersGrid');
  if (!grid) return;

  let html = '';
  // Human players
  for (let i = 0; i < _localHumans; i++) {
    const p      = profiles[i];
    const gpIdx  = p.gamepadIndex;
    const gpText = (gpIdx !== null && gpIdx !== undefined) ? `🎮 Controller ${gpIdx}` : '';
    const keyText = `${_fmtKeyShort(p.keys.up)} ${_fmtKeyShort(p.keys.down)} ${_fmtKeyShort(p.keys.left)} ${_fmtKeyShort(p.keys.right)} · Action: ${_fmtKeyShort(p.keys.action)}`;
    const savedName  = _localPlayerNames[i]  || `Player ${i + 1}`;
    const savedColor = _localPlayerColors[i] || LOCAL_DEFAULT_COLORS[i];
    const savedSkin  = _localPlayerSkins[i]  || LOCAL_DEFAULT_SKINS[i % LOCAL_DEFAULT_SKINS.length];

    // Build color swatch row for this player
    const swatches = COLOR_PALETTE.map(c =>
      `<span class="lpr-swatch${c === savedColor ? ' sel' : ''}"
             style="background:${c}"
             onclick="setLocalPlayerColor(${i},'${c}')"></span>`
    ).join('');

    html += `<div class="local-player-row active" id="lpr_${i}">
      <div class="lpr-num" style="color:${LOCAL_DEFAULT_COLORS[i]}">${i + 1}</div>
      <div class="lpr-info">
        <input class="lpr-name-input"
               id="lpr_name_${i}"
               type="text"
               maxlength="16"
               value="${savedName}"
               placeholder="Player ${i + 1}"
               oninput="setLocalPlayerName(${i}, this.value)" />
        <div class="lpr-swatches">${swatches}</div>
        <div class="lpr-skins">${PLAYER_SKINS.map(sk => `<button type="button" class="lpr-skin-btn${sk.id===savedSkin?" sel":""}" onclick="setLocalPlayerSkin(${i},'${sk.id}')">${sk.label}</button>`).join("")}</div>
        <div class="lpr-keys">${keyText}</div>
        ${gpText ? `<div class="lpr-gp">${gpText}</div>` : ''}
        <span class="lpr-team-badge" id="lpr_team_${i}"></span>
      </div>
      <button class="lpr-config-btn" onclick="openPlayerConfig(${i})">⌨️ Config</button>
    </div>`;
  }
  // Bot slots
  for (let i = 0; i < _localBots; i++) {
    const botSkin = _localBotSkins[i] || "auto";
    const botSkinBtns = `<button type="button" class="lpr-skin-btn${botSkin==="auto"?" sel":""}" onclick="setLocalBotSkin(${i},'auto')">🎲 Auto (Match Name)</button>` +
      PLAYER_SKINS.map(sk => `<button type="button" class="lpr-skin-btn${sk.id===botSkin?" sel":""}" onclick="setLocalBotSkin(${i},'${sk.id}')">${sk.label}</button>`).join("");
    html += `<div class="local-player-row bot-row">
      <div class="lpr-num">🤖</div>
      <div class="lpr-info">
        <div class="lpr-name">Bot ${i + 1}</div>
        <div class="lpr-skins">${botSkinBtns}</div>
        <div class="lpr-keys">Controlled by AI</div>
      </div>
    </div>`;
  }
  grid.innerHTML = html;
  _syncLocalBotBtns();
  _syncLocalTeamMode();
}

function setLocalPlayerName(i, val) {
  _localPlayerNames[i] = val.trim() || `Player ${i + 1}`;
  _saveLocalProfiles();
}


let _localBotSkins = [];
function setLocalBotSkin(i, skinId) {
  _localBotSkins[i] = skinId;
  renderLocalLobby();
}

function setLocalPlayerSkin(i, skinId) {
  _localPlayerSkins[i] = skinId;
  _saveLocalProfiles();
  renderLocalLobby();
}

function setLocalPlayerColor(i, hex) {
  _localPlayerColors[i] = hex;
  _saveLocalProfiles();
  renderLocalLobby();
}

function _fmtKeyShort(k) {
  if (!k) return '?';
  if (k === ' ') return 'Spc';
  return k.replace('Arrow','').replace('Key','').slice(0,4) || k.slice(0,4);
}

function openPlayerConfig(playerIndex) {
  Controls.openConfig(playerIndex, () => {
    renderLocalLobby();
  });
}

// Online: open controls config for Player 1 only
function openOnlineKeyConfig() {
  Controls.openConfig(0, () => {
    // Sync legacy keyBindings from Controls profile so existing buildInput() still works
    keyBindings = { ...Controls.getProfiles()[0].keys };
    localStorage.setItem('kb', JSON.stringify(keyBindings));
    showKeyConfig(); // refresh legacy key screen if open
  });
}

// ── Start Local Game ──────────────────────────────────────────────────
async function startLocalGame() {
  const total = _localHumans + _localBots;
  if (total < 2) {
    document.getElementById('localError').textContent = 'Need at least 2 players total.';
    return;
  }
  if (total > 4) {
    document.getElementById('localError').textContent = 'Maximum 4 players total.';
    return;
  }
  document.getElementById('localError').textContent = '';
  const btn = document.getElementById('localStartBtn');
  btn.disabled = true;
  btn.textContent = 'Starting…';

  const diff = document.getElementById('localBotDiff')?.value || 'medium';
  S.gameType = _localGameType;

  const names  = _localPlayerNames.slice(0, _localHumans).map((n, i) => n.trim() || `Player ${i + 1}`);
  const colors = _localPlayerColors.slice(0, _localHumans);
  const skins  = Array.from({length: _localHumans}, (_, i) => _localPlayerSkins[i] || LOCAL_DEFAULT_SKINS[i % LOCAL_DEFAULT_SKINS.length]);

  try {
    await LocalMode.start(_localGameType, _localHumans, _localBots, diff, names, colors, _localTeamMode, skins);
  } catch(e) {
    document.getElementById('localError').textContent = e.message || 'Failed to start.';
  } finally {
    btn.disabled = false;
    btn.textContent = '▶ Start Game';
  }
}

// ── Patch startInputLoop to handle local mode ─────────────────────────
//
// In local mode, LocalMode.startInputLoops() drives all human players.
// We hook into the game_starting SSE event path by overriding startInputLoop.
//
const _origStartInputLoop = startInputLoop;
const _origStopInputLoop  = stopInputLoop;

// Replace startInputLoop globally
window.startInputLoop = function() {
  if (LocalMode.isActive()) {
    LocalMode.startInputLoops();
  } else {
    _origStartInputLoop();
  }
};

window.stopInputLoop = function() {
  if (LocalMode.isActive()) {
    LocalMode.stopInputLoops();
  }
  _origStopInputLoop();
};

// ── Patch goLobby to stop local mode and return to modeScreen ─────────
const _origGoLobby = goLobby;
window.goLobby = function() {
  LocalMode.stop();
  _origGoLobby();
  // After goLobby shows lobbyScreen, redirect to modeScreen
  // (goLobby calls showScreen('lobbyScreen') internally, so we override)
  showScreen('modeScreen');
};

// ── Patch leaveGame similarly ─────────────────────────────────────────
const _origLeaveGame = leaveGame;
window.leaveGame = function() {
  LocalMode.stop();
  _origLeaveGame();
  showScreen('modeScreen');
};

// ── Sync Controls → legacy keyBindings on startup ─────────────────────
// The existing buildInput() in app.js reads from keyBindings (P1 only, online).
// We keep them in sync so online play uses Controls profile 0.
(function syncLegacyBindings() {
  const p0 = Controls.getProfiles()[0];
  if (p0) {
    keyBindings = { ...p0.keys };
    localStorage.setItem('kb', JSON.stringify(keyBindings));
  }
})();

// ── Override buildInput for online mode to use Controls ───────────────
// The original buildInput() reads from S.keys + keyBindings + _actionLatch.
// We augment it to also pick up gamepad input from Controls.getInput(0).
// IMPORTANT: mobile touch (joystick / d-pad / action button) writes into
// S.keys and the local _actionLatch — we must OR those in so touch still works.
const _origBuildInput = buildInput;
window.buildInput = function() {
  if (LocalMode.isActive()) {
    // Should not be called directly in local mode (each player has own loop)
    return Controls.getInput(0);
  }
  // Get keyboard + gamepad state from Controls profile 0
  const ctrl = Controls.getInput(0);

  // Get mobile touch state from legacy S.keys / keyBindings / _actionLatch
  const k = S.keys;
  const touchAction = !!k[keyBindings.action] || _actionLatch;
  _actionLatch = false; // consume latch
  const touchJump = !!k[keyBindings.jump] || _jumpLatch;
  _jumpLatch = false;

  // Merge: any source being true counts as pressed
  return {
    up:     ctrl.up    || !!k[keyBindings.up],
    down:   ctrl.down  || !!k[keyBindings.down],
    left:   ctrl.left  || !!k[keyBindings.left],
    right:  ctrl.right || !!k[keyBindings.right],
    action: ctrl.action || touchAction,
    jump:   ctrl.jump   || touchJump,
  };
};

// ═══════════════════════════════════════════════════════════ POGO PAINTER RENDERER
const _ppFxPool = [];   // client-side transient FX (sparkles, arrow waves, stun stars)
let _ppLastTick = -1;

function _ppShade(hex, amt){
  const c = (hex || "#888888").replace("#", "");
  if(c.length !== 6) return hex;
  const r = Math.max(0, Math.min(255, parseInt(c.slice(0,2), 16) + amt));
  const g = Math.max(0, Math.min(255, parseInt(c.slice(2,4), 16) + amt));
  const b = Math.max(0, Math.min(255, parseInt(c.slice(4,6), 16) + amt));
  return `rgb(${r},${g},${b})`;
}

function _ppDrawStar(x, y, r, rot, color){
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = color;
  ctx.beginPath();
  for(let i = 0; i < 8; i++){
    const a = (i * Math.PI) / 4;
    const rr = i % 2 === 0 ? r : r * 0.4;
    if(i === 0) ctx.moveTo(Math.cos(a)*rr, Math.sin(a)*rr);
    else ctx.lineTo(Math.cos(a)*rr, Math.sin(a)*rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function _ppDrawBackground(W, H, gx, gy, gw, gh){
  // Temple ruin wall backdrop (matching Crash Bash jungle ruin mood)
  const wallGrad = ctx.createLinearGradient(0, 0, 0, H);
  wallGrad.addColorStop(0, "#4c5b53");
  wallGrad.addColorStop(0.22, "#5e6c63");
  wallGrad.addColorStop(0.55, "#4d5952");
  wallGrad.addColorStop(1, "#37423b");
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, W, H);

  // Carved temple brick seams on top wall
  ctx.strokeStyle = "rgba(25,32,28,0.45)";
  ctx.lineWidth = 2;
  for(let x = 0; x < W; x += 64){
    ctx.strokeRect(x, 0, 64, 90);
    ctx.beginPath();
    ctx.strokeRect(x + 12, 16, 40, 56);
    ctx.stroke();
  }

  // Rolling jungle grass hills on sides and top edge
  ctx.fillStyle = "#6bb342";
  ctx.beginPath();
  ctx.moveTo(0, 74);
  ctx.quadraticCurveTo(95, 36, 200, 96);
  ctx.lineTo(0, 145);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#79c949";
  ctx.beginPath();
  ctx.moveTo(W, 66);
  ctx.quadraticCurveTo(W - 110, 28, W - 210, 96);
  ctx.lineTo(W, 148);
  ctx.closePath();
  ctx.fill();

  // Central small grass tuft behind the grid
  ctx.fillStyle = "#6fc145";
  ctx.beginPath();
  ctx.ellipse(W/2, gy - 8, 86, 18, 0, Math.PI, 0);
  ctx.fill();

  // Giant tree trunk on right edge
  const trunkGrad = ctx.createLinearGradient(W - 95, 0, W, 0);
  trunkGrad.addColorStop(0, "#5c341d");
  trunkGrad.addColorStop(0.5, "#784628");
  trunkGrad.addColorStop(1, "#3e2212");
  ctx.fillStyle = trunkGrad;
  ctx.beginPath();
  ctx.moveTo(W - 88, 120);
  ctx.quadraticCurveTo(W - 72, 310, W - 130, H);
  ctx.lineTo(W, H);
  ctx.lineTo(W, 120);
  ctx.closePath();
  ctx.fill();

  // Carved stone ruin blocks on left edge
  ctx.fillStyle = "#687370";
  ctx.fillRect(0, 125, 118, 120);
  ctx.fillStyle = "#7e8a86";
  ctx.fillRect(0, 125, 118, 14);
  ctx.strokeStyle = "#3c4643";
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 148, 92, 82);
  ctx.strokeRect(24, 162, 64, 54);

  // Cute purple mushrooms in jungle corners
  const drawMushroom = (mx, my, mr) => {
    ctx.fillStyle = "#b9b19c";
    ctx.fillRect(mx - mr*0.25, my, mr*0.5, mr*0.65);
    ctx.fillStyle = "#a25596";
    ctx.beginPath();
    ctx.ellipse(mx, my, mr, mr*0.68, 0, Math.PI, 0);
    ctx.ellipse(mx, my, mr, mr*0.26, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = "rgba(255,215,245,0.4)";
    ctx.beginPath();
    ctx.ellipse(mx - mr*0.28, my - mr*0.28, mr*0.22, mr*0.14, -0.4, 0, Math.PI*2);
    ctx.fill();
  };
  drawMushroom(88, 520, 26);
  drawMushroom(W - 122, 232, 16);

  // Foreground jungle leaves bottom-left & bottom-right
  const drawLeaf = (lx, ly, ang, len, col) => {
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(ang);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(len*0.45, -len*0.32, len, 0);
    ctx.quadraticCurveTo(len*0.45, len*0.32, 0, 0);
    ctx.fill();
    ctx.restore();
  };
  drawLeaf(40, H - 10, -0.8, 95, "#46a847");
  drawLeaf(10, H - 15, -0.35, 80, "#63c859");
  drawLeaf(W - 35, H - 8, -2.35, 95, "#4db04f");
  drawLeaf(W - 8, H - 18, -2.7, 78, "#72d465");

  // Carved temple border around the 8x8 arena
  const pad = 16;
  ctx.fillStyle = "#596061";
  ctx.fillRect(gx - pad, gy - pad, gw + pad*2, gh + pad*2);
  ctx.strokeStyle = "#2b3030";
  ctx.lineWidth = 4;
  ctx.strokeRect(gx - pad, gy - pad, gw + pad*2, gh + pad*2);

  // Decorative inner border bevel
  ctx.strokeStyle = "#8a9292";
  ctx.lineWidth = 2;
  ctx.strokeRect(gx - pad + 4, gy - pad + 4, gw + pad*2 - 8, gh + pad*2 - 8);

  // Small geometric fretwork marks along top & bottom border
  ctx.fillStyle = "#3b4040";
  for(let i = 0; i < 16; i++){
    const bx = gx + i * (gw / 16) + 6;
    ctx.fillRect(bx, gy - 11, 14, 6);
    ctx.fillRect(bx, gy + gh + 5, 14, 6);
  }

  // Dark inner recess around tiles
  ctx.fillStyle = "#242929";
  ctx.fillRect(gx - 3, gy - 3, gw + 6, gh + 6);
}

function _ppDrawCrate(x, y, sz, t){
  const bob = Math.sin(t * 0.08 + x * 0.05) * 2;
  const cx = x + 6, cy = y + 6 + bob, s = sz - 12;

  // Drop shadow
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(x + 8, y + sz - 9, sz - 14, 5);

  // Crate 3D side base
  ctx.fillStyle = "#4b1782";
  ctx.fillRect(cx, cy + 4, s, s - 2);

  // Main purple front face
  const g = ctx.createLinearGradient(cx, cy, cx, cy + s);
  g.addColorStop(0, "#9b4de0");
  g.addColorStop(1, "#6b26ad");
  ctx.fillStyle = g;
  ctx.fillRect(cx, cy, s, s - 4);

  // Wooden border trim
  ctx.strokeStyle = "#3c0f69";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(cx + 1, cy + 1, s - 2, s - 6);

  // Inner plank frame
  ctx.strokeStyle = "rgba(210,160,255,0.45)";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx + 5, cy + 5, s - 10, s - 14);

  // Bold yellow '!' mark
  ctx.font = `900 ${Math.round(s * 0.78)}px Impact, Arial Black, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#3a1200";
  ctx.strokeText("!", cx + s/2, cy + (s - 4)/2 + 1);
  ctx.fillStyle = "#ffd93b";
  ctx.fillText("!", cx + s/2, cy + (s - 4)/2 + 1);
}

function _ppDrawArrow(x, y, sz, direction, t){
  const cx = x + sz/2, cy = y + sz/2;
  const pulse = 1 + Math.sin(t * 0.14) * 0.09;
  const angleMap = { right: 0, down: Math.PI/2, left: Math.PI, up: -Math.PI/2 };
  const ang = angleMap[direction] || 0;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  ctx.scale(pulse, pulse);

  // Subtle glow disc behind arrow
  ctx.fillStyle = "rgba(255,230,80,0.22)";
  ctx.beginPath();
  ctx.arc(0, 0, sz * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Chunky arrow shape (pointing right in local coords)
  ctx.beginPath();
  ctx.moveTo(-sz*0.30, -sz*0.13);
  ctx.lineTo(sz*0.02, -sz*0.13);
  ctx.lineTo(sz*0.02, -sz*0.28);
  ctx.lineTo(sz*0.32, 0);
  ctx.lineTo(sz*0.02, sz*0.28);
  ctx.lineTo(sz*0.02, sz*0.13);
  ctx.lineTo(-sz*0.30, sz*0.13);
  ctx.closePath();

  ctx.lineWidth = 3;
  ctx.strokeStyle = "#2b1600";
  ctx.stroke();
  const ag = ctx.createLinearGradient(-sz*0.3, 0, sz*0.32, 0);
  ag.addColorStop(0, "#ff9900");
  ag.addColorStop(0.6, "#ffea4a");
  ag.addColorStop(1, "#ffffff");
  ctx.fillStyle = ag;
  ctx.fill();

  ctx.restore();
}

function _ppDrawCharacter(p, t){
  const cx = p.x + p.size/2;
  const groundY = p.y + p.size - 2;
  const z = p.pogo_z || 0;
  const col = p.color || "#D93838";

  const shScale = Math.max(0.55, 1 - z / 60);
  ctx.fillStyle = "rgba(0,0,0,0.38)";
  ctx.beginPath();
  ctx.ellipse(cx, groundY + 2, 16 * shScale, 7 * shScale, 0, 0, Math.PI * 2);
  ctx.fill();

  const bodyY = groundY - z - 12;
  const slot = ((p.number || 1) - 1) % 4;
  const skinId = p.skin || LOCAL_DEFAULT_SKINS[slot];
  drawSkinCharacter(skinId, col, cx, bodyY, 1.0, {
    tick: t, facing: p.facing, stunned: p.stunned, isStabbing: p.is_stabbing, showSpring: true,
  });
}

function _ppDrawCharacter_legacy_unused(p, t){

  ctx.save();
  ctx.translate(cx, bodyY);
  if(p.stunned){
    ctx.rotate(Math.sin(t * 0.5) * 0.22);
  }
  ctx.scale(flip, 1);

  // Pogo spring stem
  ctx.strokeStyle = "#222";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(0, 18);
  ctx.stroke();
  ctx.strokeStyle = p.is_stabbing ? "#fff275" : "#dce2e6";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(0, 18);
  ctx.stroke();

  // Body torso (tinted with player color)
  ctx.fillStyle = col;
  ctx.strokeStyle = "#1b1414";
  ctx.lineWidth = 2.2;
  rr(-11, -10, 22, 20, 7);
  ctx.fill();
  ctx.stroke();

  // Slot-distinct silhouette accent (inspired by IMG_7029 characters)
  const slot = ((p.number || 1) - 1) % 4;
  // Head
  const headColors = ["#e87b35", "#f2dc5d", "#8d9296", "#c47a44"];
  ctx.fillStyle = headColors[slot];
  ctx.beginPath();
  ctx.arc(0, -16, 11.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if(slot === 0){
    // Spiky tuft & ears
    ctx.fillStyle = "#e87b35";
    ctx.beginPath();
    ctx.moveTo(-7, -25); ctx.lineTo(-10, -34); ctx.lineTo(-1, -27);
    ctx.moveTo(2, -26); ctx.lineTo(8, -35); ctx.lineTo(9, -24);
    ctx.fill();
    ctx.stroke();
  } else if(slot === 1){
    // Big rectangular Cortex-style brow with N mark
    ctx.fillStyle = "#f2dc5d";
    ctx.fillRect(-9, -31, 18, 12);
    ctx.strokeRect(-9, -31, 18, 12);
    ctx.fillStyle = "#1b1414";
    ctx.font = "900 9px Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("N", 0, -25);
  } else if(slot === 2){
    // Round koala ears
    ctx.fillStyle = "#7b8085";
    ctx.beginPath();
    ctx.arc(-10, -24, 5, 0, Math.PI*2);
    ctx.arc(10, -24, 5, 0, Math.PI*2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Dino snout
    ctx.fillStyle = "#e5a38d";
    ctx.beginPath();
    ctx.ellipse(9, -14, 7, 5, 0, 0, Math.PI*2);
    ctx.fill();
    ctx.stroke();
  }

  // Expressive eyes
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(4, -17, 3.2, 0, Math.PI*2);
  ctx.fill();
  ctx.fillStyle = "#111";
  ctx.beginPath();
  ctx.arc(5.2, -17, 1.5, 0, Math.PI*2);
  ctx.fill();

  // Stab shockwave ring
  if(p.is_stabbing){
    ctx.strokeStyle = "rgba(255,245,120,0.85)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 18, 18, 8, 0, 0, Math.PI*2);
    ctx.stroke();
  }

  // Stun stars circling head
  if(p.stunned){
    for(let i = 0; i < 3; i++){
      const a = t * 0.16 + i * (Math.PI * 2 / 3);
      _ppDrawStar(Math.cos(a) * 16, -30 + Math.sin(a) * 5, 5, a, "#ffffff");
    }
  }

  ctx.restore();
}

function _ppDrawHudTop(s, W){
  // Orange arcade timer in top center (matching 01:04 style in IMG_7029.jpeg)
  const timerStr = s.timer_display || "01:30";
  const urgent = (s.time_remaining || 90) <= 10;
  ctx.save();
  ctx.font = "900 40px 'Arial Black', Impact, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 7;
  ctx.strokeStyle = "#3a1400";
  ctx.strokeText(timerStr, W / 2, 46);
  ctx.fillStyle = urgent && Math.floor(s.tick / 12) % 2 === 0 ? "#ff3b30" : "#ff8b14";
  ctx.fillText(timerStr, W / 2, 46);

  // Inner yellow highlight stroke
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#ffd95a";
  ctx.strokeText(timerStr, W / 2, 46);
  ctx.restore();

  // Player corner portrait badges & 3-digit padded scores
  const players = Object.values(s.players || {}).sort((a, b) => (a.number || 1) - (b.number || 1));
  const positions = [
    { x: 95,  y: 44 },
    { x: 210, y: 44 },
    { x: W - 210, y: 44 },
    { x: W - 95,  y: 44 },
  ];

  players.forEach((p, i) => {
    const pos = positions[i] || positions[0];
    const scoreStr = String(p.score || 0).padStart(3, "0");

    // Avatar circle colored to match player's paint color
    ctx.fillStyle = p.color || "#888";
    ctx.strokeStyle = "#1c120d";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y - 10, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mini initial/label inside portrait
    const nm = (typeof playerName === "function" ? playerName(p) : (p.name || `P${p.number}`)).slice(0, 2).toUpperCase();
    ctx.font = "900 13px Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2.5;
    ctx.strokeText(nm, pos.x, pos.y - 10);
    ctx.fillText(nm, pos.x, pos.y - 10);

    // Orange arcade score readout below portrait
    ctx.font = "900 30px 'Arial Black', Impact, sans-serif";
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#3a1400";
    ctx.strokeText(scoreStr, pos.x, pos.y + 25);
    ctx.fillStyle = "#ff9119";
    ctx.fillText(scoreStr, pos.x, pos.y + 25);
  });

  // In 2v2 mode, show compact Team A vs Team B sum pills right under the timer
  if(s.team_mode && s.teams){
    const scA = s.teams.A ? s.teams.A.score : 0;
    const scB = s.teams.B ? s.teams.B.score : 0;
    ctx.font = "800 12px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    rr(W/2 - 96, 68, 192, 20, 10);
    ctx.fill();
    ctx.fillStyle = "#ff6b6b";
    ctx.fillText(`Team A: ${scA}`, W/2 - 48, 78);
    ctx.fillStyle = "#ccc";
    ctx.fillText("vs", W/2, 78);
    ctx.fillStyle = "#6ca0ff";
    ctx.fillText(`Team B: ${scB}`, W/2 + 48, 78);
  }
}

function renderPogoPainter(s){
  const W = s.arena_w || 800;
  const H = s.arena_h || 600;
  const gs = s.grid_size || 8;
  const ts = s.tile_size || 56;
  const gx = s.grid_x || 176;
  const gy = s.grid_y || 104;
  const gw = gs * ts;
  const gh = gs * ts;

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cw = canvas.width || W;
  const ch = canvas.height || H;
  const scaleX = cw / W;
  const scaleY = ch / H;
  ctx.scale(scaleX, scaleY);

  // 1. Background jungle temple & carved border
  _ppDrawBackground(W, H, gx, gy, gw, gh);

  // 2. Collect new server FX events (once per tick)
  if(s.tick !== _ppLastTick){
    _ppLastTick = s.tick;
    for(const ev of (s.fx_events || [])){
      if(ev.type === "crate_burst"){
        _ppFxPool.push({ kind: "burst", col: ev.col, row: ev.row, color: ev.color, life: 28, maxLife: 28 });
        _ppFxPool.push({ kind: "score_pop", col: ev.col, row: ev.row, color: ev.color, bonus: ev.bonus || 0, life: 54, maxLife: 54 });
        if(ev.cleared_tiles && ev.cleared_tiles.length){
          _ppFxPool.push({ kind: "clear", tiles: ev.cleared_tiles, color: ev.color, life: 18, maxLife: 18 });
        }
      } else if(ev.type === "arrow_wave"){
        _ppFxPool.push({ kind: "wave", tiles: ev.tiles || [], color: ev.color, life: 20, maxLife: 20 });
      }
    }
  }

  // 3. Draw 8x8 (64) tiles with Crash Bash beveled look
  const players = s.players || {};
  const grid = s.grid || [];
  for(let r = 0; r < gs; r++){
    for(let c = 0; c < gs; c++){
      const x = gx + c * ts;
      const y = gy + r * ts;
      const ownerId = (grid[r] && grid[r][c]) || null;
      const owner = ownerId ? players[ownerId] : null;
      const baseCol = owner ? owner.color : "#7d8285";

      ctx.fillStyle = baseCol;
      ctx.fillRect(x + 1, y + 1, ts - 2, ts - 2);

      // Top/left glossy bevel highlight
      ctx.fillStyle = owner ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.16)";
      ctx.fillRect(x + 2, y + 2, ts - 4, 4);
      ctx.fillRect(x + 2, y + 2, 4, ts - 4);

      // Bottom/right recessed stone shadow
      ctx.fillStyle = owner ? _ppShade(baseCol, -48) : "rgba(0,0,0,0.28)";
      ctx.fillRect(x + 2, y + ts - 6, ts - 4, 4);
      ctx.fillRect(x + ts - 6, y + 2, 4, ts - 4);

      // Crisp inner tile seam
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 1, y + 1, ts - 2, ts - 2);
    }
  }

  // 4. Arrow pickups
  for(const a of (s.arrows || [])){
    _ppDrawArrow(gx + a.col * ts, gy + a.row * ts, ts, a.direction, s.tick);
  }

  // 5. Purple '!' crates
  for(const c of (s.crates || [])){
    _ppDrawCrate(gx + c.col * ts, gy + c.row * ts, ts, s.tick);
  }

  // 6. Active wave & burst FX
  for(let i = _ppFxPool.length - 1; i >= 0; i--){
    const fx = _ppFxPool[i];
    const alpha = fx.life / fx.maxLife;
    if(fx.kind === "clear"){
      ctx.fillStyle = `rgba(255,255,255,${(alpha * 0.72).toFixed(2)})`;
      for(const [tc, tr] of fx.tiles){
        ctx.fillRect(gx + tc * ts + 2, gy + tr * ts + 2, ts - 4, ts - 4);
      }
    } else if(fx.kind === "wave"){
      ctx.fillStyle = `rgba(255,255,255,${(alpha * 0.55).toFixed(2)})`;
      for(const [tc, tr] of fx.tiles){
        ctx.fillRect(gx + tc * ts + 3, gy + tr * ts + 3, ts - 6, ts - 6);
      }
    } else if(fx.kind === "burst"){
      const cx = gx + (fx.col + 0.5) * ts;
      const cy = gy + (fx.row + 0.5) * ts;
      const spread = (1 - alpha) * 42;
      for(let k = 0; k < 8; k++){
        const ang = (k * Math.PI) / 4 + (1 - alpha) * 2.8;
        _ppDrawStar(cx + Math.cos(ang)*spread, cy + Math.sin(ang)*spread, 9 * alpha + 2, ang, k % 2 === 0 ? "#ffe042" : "#ffffff");
      }
    } else if(fx.kind === "score_pop"){
      const progress = 1 - alpha;
      const cx = gx + (fx.col + 0.5) * ts;
      const cy = gy + (fx.row + 0.35) * ts - progress * 54;
      // Pop-in elastic scale so the crate score number looks HUGE and punchy
      const popScale = progress < 0.18 ? 0.6 + (progress / 0.18) * 0.9 : 1.5 - (progress - 0.18) * 0.35;
      ctx.save();
      ctx.globalAlpha = alpha < 0.25 ? alpha / 0.25 : 1;
      ctx.translate(cx, cy);
      ctx.scale(popScale, popScale);
      ctx.font = "900 44px 'Arial Black', Impact, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = `+${fx.bonus}`;
      ctx.lineWidth = 8;
      ctx.strokeStyle = "#2b0d00";
      ctx.strokeText(label, 0, 0);
      ctx.fillStyle = "#ffae19";
      ctx.fillText(label, 0, 0);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff4a3";
      ctx.strokeText(label, 0, 0);
      ctx.restore();
    }
    fx.life -= 1;
    if(fx.life <= 0) _ppFxPool.splice(i, 1);
  }

  // 7. Players (depth-sorted by y so overlapping characters stack properly)
  Object.values(players)
    .sort((a, b) => a.y - b.y)
    .forEach(p => _ppDrawCharacter(p, s.tick));

  // 8. Top arcade HUD matching IMG_7029.jpeg
  _ppDrawHudTop(s, W);

  ctx.restore();
}


// ═══════════════════════════════════════════════════════════ ICE BATTLE RENDERER (BOMB POLAR PANIC)
const _ibFxPool = [];
let _ibLastTick = -1;

function _ibDrawBombSprite(x, y, r, rotDeg){
  ctx.save();
  ctx.translate(x, y);
  if(rotDeg) ctx.rotate(rotDeg * Math.PI / 180);
  ctx.fillStyle = "#22252b";
  ctx.strokeStyle = "#0b0d10";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  ctx.beginPath(); ctx.arc(-r*0.32, -r*0.32, r*0.28, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#ff9d2e";
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(r*0.45, -r*0.65); ctx.lineTo(r*0.85, -r*1.05); ctx.stroke();
  ctx.fillStyle = "#ffe042";
  ctx.beginPath(); ctx.arc(r*0.92, -r*1.12, 3.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function _ibDrawOceanAndIce(W, H, cx, cy, rad, tick){
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, H);
  oceanGrad.addColorStop(0, "#1c1c28");
  oceanGrad.addColorStop(0.55, "#232535");
  oceanGrad.addColorStop(1, "#161924");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, W, H);

  const iceDepth = 28;
  const cliffGrad = ctx.createLinearGradient(0, cy, 0, cy + rad + iceDepth);
  cliffGrad.addColorStop(0, "#4b79c9");
  cliffGrad.addColorStop(1, "#1f3c75");
  ctx.fillStyle = cliffGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy + iceDepth, rad + 4, rad * 0.66 + 4, 0, 0, Math.PI * 2);
  ctx.fill();

  const iceGrad = ctx.createRadialGradient(cx - 40, cy - 30, 18, cx, cy, rad);
  iceGrad.addColorStop(0, "#5c8fe0");
  iceGrad.addColorStop(0.55, "#2f5eb5");
  iceGrad.addColorStop(1, "#173169");
  ctx.fillStyle = iceGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rad, rad * 0.66, 0, 0, Math.PI * 2);
  ctx.fill();

  const chunks = 34;
  for(let i = 0; i < chunks; i++){
    const a = (i / chunks) * Math.PI * 2;
    const bx = cx + Math.cos(a) * (rad + 2);
    const by = cy + Math.sin(a) * (rad * 0.66 + 2);
    ctx.fillStyle = i % 2 === 0 ? "#b8d6f5" : "#8fb8e6";
    ctx.strokeStyle = "#2b4a7d";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(bx, by, 13, 8.5, a, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }
}

function _ibDrawPolarBearAndRider(p, tick, cy, iceScaleY){
  const px = p.x + p.size / 2;
  const py = cy + (p.y + p.size / 2 - cy) * iceScaleY;
  const flip = p.facing === "left" ? -1 : 1;
  const bob = p.has_bear ? Math.abs(Math.sin(tick * 0.12 + (p.number || 1))) * 2 : 0;

  if(p.has_bear){
    ctx.save();
    ctx.translate(px, py - bob);
    ctx.scale(flip, 1);
    ctx.fillStyle = "#f2f7fc";
    ctx.strokeStyle = "#2b3b4f";
    ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(0, 0, 17, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(14, -4, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  } else {
    // Bearless / slowed indicator ring
    ctx.save();
    ctx.strokeStyle = "rgba(255,95,95,0.85)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(px, py + 8, 16, 7, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  const slot = ((p.number || 1) - 1) % 4;
  const skinId = p.skin || LOCAL_DEFAULT_SKINS[slot];
  drawSkinCharacter(skinId, p.color, px, py - (p.has_bear ? 14 : 4) - bob, 0.86, {
    tick, facing: p.facing, stunned: p.stunned, isStabbing: false, showSpring: false,
  });

  if(p.held_bomb){
    _ibDrawBombSprite(px, py - (p.has_bear ? 44 : 32) - bob, 9, 0);
  }
}

function _ibDrawHudTop(s, W){
  const timerStr = s.timer_display || "01:30";
  const urgent = (s.time_remaining !== undefined ? s.time_remaining : 90) <= 10;
  ctx.save();
  ctx.font = "900 36px 'Arial Black', Impact, sans-serif";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineWidth = 7; ctx.strokeStyle = "#3a1400";
  ctx.strokeText(timerStr, W/2, 38);
  ctx.fillStyle = urgent && Math.floor((s.tick || 0) / 12) % 2 === 0 ? "#ff3b30" : "#ff8b14";
  ctx.fillText(timerStr, W/2, 38);
  ctx.restore();

  const players = Object.values(s.players || {}).sort((a, b) => (a.number || 1) - (b.number || 1));
  const slots = [{ x: 92, y: 38 }, { x: 226, y: 38 }, { x: W - 226, y: 38 }, { x: W - 92, y: 38 }];
  players.forEach((p, i) => {
    const pos = slots[i] || slots[0];
    const nrgFrac = Math.max(0, Math.min(1, (p.energy || 0) / (p.max_energy || 100)));
    ctx.save();
    ctx.globalAlpha = p.eliminated ? 0.35 : 1;
    ctx.fillStyle = p.color || "#888";
    ctx.strokeStyle = "#1b1414"; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(pos.x, pos.y - 6, 16, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

    const bw = 78, bh = 11, bx = pos.x - bw/2 + 6, by = pos.y + 16;
    ctx.fillStyle = "#2b1919"; rr(bx, by, bw, bh, 3); ctx.fill();
    if(nrgFrac > 0){
      ctx.fillStyle = p.has_bear ? "#52d12c" : "#ff5a4d";
      rr(bx, by, bw * nrgFrac, bh, 3); ctx.fill();
    }
    ctx.strokeStyle = "#d9f5c6"; ctx.lineWidth = 1.5; rr(bx, by, bw, bh, 3); ctx.stroke();
    ctx.restore();
  });
}

function renderIceBattle(s){
  if(!s || !canvas || !ctx) return;
  const W = s.arena_w || 800, H = s.arena_h || 600;
  const cx = s.arena_cx || 400, cy = s.arena_cy || 332;
  const rad = s.ice_radius || 312, iceScaleY = 0.66, tick = s.tick || 0;

  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cw = canvas.width || W, ch = canvas.height || H;
  ctx.scale(cw / W, ch / H);

  _ibDrawOceanAndIce(W, H, cx, cy, rad, tick);

  for(const bp of (s.bomb_pickups || [])){
    const bx = bp.x + bp.size / 2;
    const by = cy + (bp.y + bp.size / 2 - cy) * iceScaleY;
    _ibDrawBombSprite(bx, by, 12, Math.sin(tick * 0.1 + bx) * 10);
  }

  Object.values(s.players || {})
    .filter(p => !p.eliminated)
    .sort((a, b) => a.y - b.y)
    .forEach(p => _ibDrawPolarBearAndRider(p, tick, cy, iceScaleY));

  for(const tb of (s.thrown_bombs || [])){
    const tx = tb.x;
    const ty = cy + (tb.y - cy) * iceScaleY;
    _ibDrawBombSprite(tx, ty, 11, tb.rot || 0);
  }

  if(tick !== _ibLastTick){
    _ibLastTick = tick;
    for(const ev of (s.fx_events || [])){
      if(ev.type === "bomb_blast" || ev.type === "bomb_ko" || ev.type === "water_splash"){
        _ibFxPool.push({ ...ev, life: 22, maxLife: 22 });
      }
    }
  }
  for(let i = _ibFxPool.length - 1; i >= 0; i--){
    const fx = _ibFxPool[i];
    const alpha = fx.life / fx.maxLife;
    const fy = cy + (fx.y - cy) * iceScaleY;
    ctx.strokeStyle = fx.type === "bomb_ko" ? `rgba(255,60,60,${alpha.toFixed(2)})` : `rgba(255,215,90,${alpha.toFixed(2)})`;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(fx.x, fy, 36*(1.3-alpha), 24*(1.3-alpha), 0, 0, Math.PI * 2); ctx.stroke();
    fx.life -= 1;
    if(fx.life <= 0) _ibFxPool.splice(i, 1);
  }

  const fallingSet = new Set(s.falling_pids || []);
  if(fallingSet.has(S.playerId)){
    ctx.save();
    ctx.font = "900 22px 'Arial Black', sans-serif";
    ctx.textAlign = "center"; ctx.lineWidth = 5; ctx.strokeStyle = "#1a0800";
    ctx.strokeText("TAP JUMP / ACTION TO CLIMB BACK!", W/2, H - 24);
    ctx.fillStyle = "#ffe042";
    ctx.fillText("TAP JUMP / ACTION TO CLIMB BACK!", W/2, H - 24);
    ctx.restore();
  }

  _ibDrawHudTop(s, W);
  ctx.restore();
}

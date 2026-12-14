"use strict";
/* KNIGHT BRAWL — MVP platform fighter
 * Built on the gothic_knight 5-state sprite atlas (idle/walk/attack/hurt/death).
 * Logical resolution 480x270, pixel-perfect, CSS-scaled with image-rendering: pixelated.
 * P1: A/D move, W jump (double), F light / G heavy / H lunge, S+F sweep.  P2 (2P mode): arrows + K/L/;.
 * Menu: press 1 = vs CPU, 2 = two players. R = restart.
 */
(() => {
const W = 480, H = 270;
const cv = document.getElementById("game");
const ctx = cv.getContext("2d");
ctx.imageSmoothingEnabled = false;

/* ---------- assets (per-character) ---------- */
const CHARS = ASSETS.characters;
const CHAR_KEYS = Object.keys(CHARS);
const imgCache = {};
function sheetFor(chKey, state) {
  const sp = CHARS[chKey].sprites;
  if (!sp[state]) state = "idle"; /* pack predates this state — fall back */
  const id = chKey + "/" + state;
  if (!imgCache[id]) {
    const img = new Image();
    img.src = "data:image/png;base64," + sp[state].b64;
    imgCache[id] = img;
  }
  return imgCache[id];
}
/* tinted variant for player 2: hue-rotate + slight darken, per character */
const tintCache = {};
function tintedSheet(chKey, state) {
  const id = chKey + "/" + state;
  if (tintCache[id]) return tintCache[id];
  const src = sheetFor(chKey, state);
  if (!src.complete || !src.naturalWidth) return src; /* not loaded yet — retry next frame */
  const c = document.createElement("canvas");
  c.width = src.width; c.height = src.height;
  const g = c.getContext("2d");
  g.filter = "hue-rotate(150deg) saturate(1.15) brightness(0.9)";
  g.drawImage(src, 0, 0);
  tintCache[id] = c;
  return c;
}

/* ---------- stage ---------- */
const MAIN = { x0: 70, x1: 410, y: 200 };
const LEDGES = [
  { x0: 96, x1: 158, y: 148 },
  { x0: 322, x1: 384, y: 148 },
  { x0: 205, x1: 275, y: 104 },
];
const BLAST = { l: -50, r: W + 50, t: -320, b: H + 60 };

/* ---------- attack variants ----------
 * light (attack): quick jab, all fighters
 * attack2 heavy:  slow wind-up, big damage + knockback
 * attack3 lunge:  dashes forward through the swing
 * attack4 sweep:  crouching low hit; only connects with grounded foes */
const ATTACKS = {
  attack:  { dmg: 9,  cd: 0.55, reach: 38, rw: 34, rh: 42, low: false },
  attack2: { dmg: 16, cd: 1.00, reach: 46, rw: 40, rh: 54, low: false },
  attack3: { dmg: 11, cd: 0.80, reach: 44, rw: 38, rh: 40, low: false, lunge: 250 },
  attack4: { dmg: 7,  cd: 0.50, reach: 36, rw: 38, rh: 26, low: true },
};
const isAtkState = s => !!ATTACKS[s];

/* ---------- input: keyboard + gamepads ---------- */
const keys = {};
window.addEventListener("keydown", e => {
  keys[e.code] = true;
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  handleMenuKey(e.code);
});
window.addEventListener("keyup", e => { keys[e.code] = false; });

/* Gamepad API — standard mapping: A(0) jump, X(2) attack, dpad 12/13/14/15,
 * left stick axis0. P1 merges keyboard WASD/F + pad 0; P2 merges arrows/K +
 * pad 1. With a single pad connected and P2 as CPU, pad 0 also drives P2. */
const padPrev = {};   /* padIndex -> {a, x, y, l, r, d} edges */
const padLast = {};   /* padIndex -> last-seen activity (menu use) */
function padSnapshot(i) {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = pads && pads[i];
  if (!gp || !gp.connected) return null;
  const b = j => !!(gp.buttons[j] && gp.buttons[j].pressed);
  const ax = gp.axes[0] || 0;
  return {
    left:  b(14) || ax < -0.4,
    right: b(15) || ax > 0.4,
    down:  b(13) || (gp.axes[1] || 0) > 0.5,
    up:    b(12) || (gp.axes[1] || 0) < -0.5,
    a: b(0), x: b(2), y: b(3), b: b(1), start: b(9),
  };
}
function padEdges(i) {
  const s = padSnapshot(i);
  const prev = padPrev[i] || {};
  padPrev[i] = s || {};
  if (!s) return null;
  return { s,
    aEdge: s.a && !prev.a, xEdge: s.x && !prev.x,
    yEdge: s.y && !prev.y, bEdge: s.b && !prev.b, startEdge: s.start && !prev.start,
    lEdge: s.left && !prev.left, rEdge: s.right && !prev.right,
  };
}

/* ---------- audio (tiny square-wave blips) ---------- */
let AC = null;
function blip(freq, dur, vol = 0.06, slide = 0) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = "square"; o.frequency.value = freq;
    if (slide) o.frequency.linearRampToValueAtTime(freq + slide, AC.currentTime + dur);
    g.gain.value = vol;
    g.gain.exponentialRampToValueAtTime(0.001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* audio unavailable — silent */ }
}

/* ---------- fighter ---------- */
const GRAV = 760, MAXFALL = 270, WALK = 92, JUMP1 = -252, JUMP2 = -238;
class Fighter {
  constructor(name, chKey, x, facing, tinted, controls, isCPU, padIndex) {
    this.name = name; this.chKey = chKey; this.x = x; this.y = MAIN.y; this.vx = 0; this.vy = 0;
    this.facing = facing; this.tinted = tinted; this.controls = controls; this.isCPU = isCPU;
    this.padIndex = padIndex == null ? -1 : padIndex;
    this.onGround = false; this.jumps = 0;
    this.state = "idle"; this.stateT = 0; this.animT = 0;
    this.dmg = 0; this.stocks = 3; this.invuln = 0; this.stun = 0;
    this.atkCd = 0; this.dropT = 0; this.dead = false; this.deathT = 0;
    this.ai = { t: 0, move: 0, wantAttack: false };
  }
  get sheet() { return this.tinted ? tintedSheet(this.chKey, this.state) : sheetFor(this.chKey, this.state); }
  get meta() { const sp = CHARS[this.chKey].sprites; return sp[this.state] || sp.idle; }
  setState(s) { if (this.state !== s) { this.state = s; this.stateT = 0; this.animT = 0; } }

  hurtFrames() { return this.state === "hurt" ? 4 : 0; }

  hitBy(atk, attacker) {
    if (this.invuln > 0 || this.dead) return;
    const kb = 88 + this.dmg * 1.25 + atk.dmg * 1.1;
    const dir = Math.sign(this.x - attacker.x) || attacker.facing;
    this.vx = dir * kb;
    this.vy = -Math.abs(kb) * 0.62 - 60;
    this.dmg = Math.min(999, this.dmg + atk.dmg);
    this.stun = 0.46;
    this.invuln = 0.25;
    this.setState("hurt");
    this.onGround = false;
    spawnParticles(this.x, this.y - 34, 8, "#ffd23f");
    shake = Math.min(6, 2 + atk.dmg * 0.15);
    hitstop = 0.055;
    blip(220, 0.09, 0.07, 90);
  }

  update(dt, foe) {
    if (this.dead) { this.deathT += dt; return; }
    this.stateT += dt; this.animT += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.stun = Math.max(0, this.stun - dt);
    this.atkCd = Math.max(0, this.atkCd - dt);

    let mx = 0, wantJump = false, wantAtk = false, wantHeavy = false, wantLunge = false, wantDrop = false;
    if (this.stun <= 0) {
      if (this.isCPU) { this.think(dt, foe); mx = this.ai.move; wantJump = this.ai.jump;
        wantAtk = this.ai.wantAttack; wantHeavy = this.ai.wantHeavy; wantLunge = this.ai.wantLunge; }
      else {
        const c = this.controls;
        mx = (keys[c.right] ? 1 : 0) - (keys[c.left] ? 1 : 0);
        wantJump = !!keys[c.jump]; wantAtk = !!keys[c.attack];
        wantHeavy = !!keys[c.heavy]; wantLunge = !!keys[c.lunge];
        wantDrop = !!keys[c.down];
        const pe = this.padIndex >= 0 ? padFrame[this.padIndex] : null;
        if (pe) {
          if (!mx) mx = (pe.s.right ? 1 : 0) - (pe.s.left ? 1 : 0);
          wantJump = wantJump || pe.aEdge;
          wantAtk = wantAtk || pe.xEdge;
          wantHeavy = wantHeavy || pe.yEdge;
          wantLunge = wantLunge || pe.bEdge;
          wantDrop = wantDrop || pe.s.down;
        }
      }
    }
    const wantDir = Math.sign(mx) || 0;

    if (isAtkState(this.state)) {
      const spec = ATTACKS[this.state];
      const dur = 4 / this.meta.fps;
      if (this.stateT >= dur) this.setState("idle");
      mx = 0; // committed to swing — no movement, but turning is allowed
      if (wantDir !== 0) this.facing = wantDir;
      if (spec.lunge && this.onGround) this.vx = this.facing * spec.lunge * (1 - this.stateT / dur);
    } else if (this.stun > 0) {
      /* airborne knockback; hurt anim plays */
      if (this.state !== "hurt") this.setState("hurt");
    } else {
      this.vx = this.onGround ? mx * WALK : this.vx + mx * WALK * 3.2 * dt;
      if (wantDir !== 0) this.facing = wantDir;
      if (!this.onGround) this.vx = Math.max(-WALK * 1.25, Math.min(WALK * 1.25, this.vx));
      if (wantJump && !this.jumpHeld) {
        if (this.onGround) { this.vy = JUMP1; this.onGround = false; this.jumps = 1; blip(340, 0.07, 0.04, 120); }
        else if (this.jumps < 2) { this.vy = JUMP2; this.jumps = 2; blip(400, 0.07, 0.04, 140); }
      }
      this.jumpHeld = wantJump;
      if (wantDrop && this.onLedge && this.onGround) this.dropT = 0.2;
      /* pick the attack: down+light = low sweep, else heavy / lunge / light */
      let atkKind = null;
      if (this.atkCd <= 0) {
        if (wantHeavy) atkKind = "attack2";
        else if (wantLunge) atkKind = "attack3";
        else if (wantAtk) atkKind = (this.onGround && wantDrop) ? "attack4" : "attack";
      }
      if (atkKind) {
        const spec = ATTACKS[atkKind];
        this.setState(atkKind); this.stateT = 0; this.animT = 0;
        this.atkCd = spec.cd; this.hitDone = false;
        if (spec.lunge) this.vx = this.facing * spec.lunge * 0.5;
        blip(atkKind === "attack2" ? 300 : atkKind === "attack3" ? 420 : atkKind === "attack4" ? 610 : 520,
             atkKind === "attack2" ? 0.10 : 0.06, 0.05, atkKind === "attack3" ? 160 : -180);
      }
      if (this.state === "hurt") this.setState("idle");
      else if (!isAtkState(this.state))
        this.setState(this.onGround ? (mx !== 0 ? "walk" : "idle") : (this.vy < 0 ? "jump" : "fall"));
    }

    /* drop-through ledges */
    if (this.dropT > 0) { this.dropT -= dt; }

    /* gravity + integrate */
    this.vy = Math.min(MAXFALL, this.vy + GRAV * dt);
    const wasGround = this.onGround;
    this.onGround = false;
    this.onLedge = false;
    const prevY = this.y;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    /* land on main platform */
    if (this.vy >= 0 && this.dropT <= 0) {
      const plats = [MAIN, ...LEDGES];
      for (const p of plats) {
        if (this.x > p.x0 && this.x < p.x1 && prevY <= p.y + 1 && this.y >= p.y) {
          this.y = p.y; this.vy = 0; this.onGround = true;
          if (p !== MAIN) this.onLedge = true;
          this.jumps = 0;
          if (!wasGround) spawnParticles(this.x, this.y, 3, "#9be26b");
          break;
        }
      }
    }

    /* blast zones */
    if (this.x < BLAST.l || this.x > BLAST.r || this.y > BLAST.b || this.y < BLAST.t) {
      this.stocks -= 1;
      spawnParticles(clamp(this.x, 10, W - 10), clamp(this.y - 30, 10, H - 10), 22, this.tinted ? "#b46bff" : "#ffd23f");
      shake = 8; flash = 0.35;
      blip(160, 0.3, 0.09, -120);
      if (this.stocks <= 0) {
        this.dead = true; this.deathT = 0; this.x = 240; this.y = MAIN.y; this.vx = 0; this.vy = 0;
        this.setState("death");
        gameOver = true; gameOverT = 0;
      } else {
        this.x = 240; this.y = 60; this.vx = 0; this.vy = 0; this.dmg = 0;
        this.invuln = 1.4; this.stun = 0; this.setState("idle");
      }
    }

    /* attack hitbox: active frames 1..3 of 4 @ fps */
    const atkSpec = ATTACKS[this.state];
    if (atkSpec && !this.hitDone && foe && !foe.dead) {
      const t01 = this.stateT * this.meta.fps; /* frame float */
      if (t01 >= 0.8 && t01 <= 3.0) {
        const low = atkSpec.low;
        /* sweep only connects with grounded foes */
        const connectable = !low || foe.onGround;
        if (connectable) {
          const hx = this.x + this.facing * atkSpec.reach;
          const hy = this.y - (low ? 14 : 34);
          const fy = foe.y - (low ? 14 : 34);
          const dx = foe.x - hx, dy = fy - hy;
          if (Math.abs(dx) < atkSpec.rw && Math.abs(dy) < atkSpec.rh) {
            this.hitDone = true;
            foe.hitBy({ dmg: atkSpec.dmg + Math.floor(Math.random() * 4) }, this);
          }
        }
      }
    }
  }

  think(dt, foe) {
    this.ai.t -= dt; this.ai.jump = false; this.ai.wantAttack = false;
    this.ai.wantHeavy = false; this.ai.wantLunge = false;
    if (this.ai.t > 0) return;
    this.ai.t = 0.12 + Math.random() * 0.1;
    const offstage = this.x < MAIN.x0 - 6 || this.x > MAIN.x1 + 6;
    if (offstage && this.y > 120) {
      /* recover */
      this.ai.move = this.x < 240 ? 1 : -1;
      if (this.vy > 40 && this.jumps < 2) this.ai.jump = true;
      return;
    }
    if (!foe || foe.dead) { this.ai.move = 0; return; }
    const dx = foe.x - this.x, dy = foe.y - this.y;
    const adx = Math.abs(dx);
    if (dy < -55 && adx < 70 && Math.random() < 0.5) { this.ai.jump = true; this.ai.move = Math.sign(dx); return; }
    if (adx > 52) this.ai.move = Math.sign(dx);
    else if (adx < 30 && Math.random() < 0.25) this.ai.move = -Math.sign(dx);
    else this.ai.move = 0;
    if (adx < 58 && Math.abs(dy) < 36 && this.atkCd <= 0 && Math.random() < 0.75) {
      this.facing = Math.sign(dx) || this.facing;
      /* mix up the arsenal: 15% heavy, 15% lunge, else light */
      const r = Math.random();
      if (r < 0.15) this.ai.wantHeavy = true;
      else if (r < 0.30) this.ai.wantLunge = true;
      else this.ai.wantAttack = true;
    } else if (adx > 60) this.facing = Math.sign(dx) || this.facing;
  }

  draw(ctx) {
    if (this.invuln > 0 && Math.floor(this.invuln * 14) % 2 === 0 && !this.dead) return;
    const m = this.meta;
    const total = m.cols * m.frame_w;
    let fi = Math.floor(this.animT * m.fps);
    if (m.loop) fi %= m.cols; else fi = Math.min(fi, m.cols - 1);
    const img = this.sheet;
    if (!img.width) return; /* sprite sheet still decoding — skip this frame */
    const sx = fi * m.frame_w;
    ctx.save();
    ctx.translate(Math.round(this.x), Math.round(this.y));
    if (this.facing < 0) ctx.scale(-1, 1);
    /* anchor: baseline_y (feet row in frame) at fighter origin, pivot_x at 0 */
    ctx.drawImage(img, sx, 0, m.frame_w, m.frame_h, -m.pivot_x, -m.baseline_y, m.frame_w, m.frame_h);
    ctx.restore();
  }
}

/* ---------- particles ---------- */
const parts = [];
function spawnParticles(x, y, n, color) {
  for (let i = 0; i < n; i++) {
    parts.push({ x, y, vx: (Math.random() - 0.5) * 160, vy: -Math.random() * 140 - 20,
      life: 0.4 + Math.random() * 0.3, color, s: 1 + Math.floor(Math.random() * 2) });
  }
}

/* ---------- game state ---------- */
let p1, p2, gameOver = false, gameOverT = 0, mode = null;
let sel1 = 0, sel2 = 1;
let shake = 0, flash = 0, hitstop = 0;
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function startGame(m) {
  mode = m;
  const c1 = CHAR_KEYS[sel1 % CHAR_KEYS.length];
  const c2 = CHAR_KEYS[sel2 % CHAR_KEYS.length];
  p1 = new Fighter(CHARS[c1].display, c1, 160, 1, false, { left: "KeyA", right: "KeyD", jump: "KeyW", attack: "KeyF", heavy: "KeyG", lunge: "KeyH", down: "KeyS" }, false, 0);
  p2 = new Fighter((c2 === c1 ? "SHADOW " : "") + CHARS[c2].display, c2, 320, -1, true, { left: "ArrowLeft", right: "ArrowRight", jump: "ArrowUp", attack: "KeyK", heavy: "KeyL", lunge: "Semicolon", down: "ArrowDown" }, m === 1, 1);
  gameOver = false; parts.length = 0; shake = 0; flash = 0;
}

function drawCharSelect() {
  ctx.fillStyle = "rgba(10,6,18,0.7)"; ctx.fillRect(0, 40, W, 42);
  ctx.fillStyle = "#ffd23f"; ctx.font = "bold 20px monospace"; ctx.textAlign = "center";
  ctx.fillText("KNIGHT BRAWL", W / 2, 66);
  ctx.textAlign = "left";
  ctx.font = "9px monospace"; ctx.textAlign = "center";
  for (const [xi, label, sel, col] of [
    [130, "P1  (A/D)", sel1, "#ffd23f"],
    [350, "P2/CPU  (\u2190/\u2192)", sel2, "#b46bff"],
  ]) {
    const key = CHAR_KEYS[sel % CHAR_KEYS.length];
    const ch = CHARS[key];
    const m = ch.sprites.idle;
    const img = sheetFor(key, "idle");
    ctx.save();
    ctx.fillStyle = "rgba(20,12,36,0.75)"; ctx.fillRect(xi - 46, 90, 92, 118);
    ctx.strokeStyle = col; ctx.strokeRect(xi - 45.5, 90.5, 91, 117);
    const s = Math.min(80 / m.frame_w, 80 / m.frame_h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0, m.frame_w, m.frame_h,
      xi - m.frame_w * s / 2, 200 - m.frame_h * s, m.frame_w * s, m.frame_h * s);
    ctx.fillStyle = col; ctx.font = "bold 8px monospace";
    ctx.fillText(label, xi, 110);
    ctx.fillStyle = "#f5f2ff"; ctx.font = "10px monospace";
    ctx.fillText(ch.display, xi, 202);
    ctx.restore();
  }
  ctx.fillStyle = "#cbb8e8"; ctx.font = "8px monospace";
  ctx.fillText("press 1 = vs CPU    2 = two players", W / 2, 224);
  ctx.textAlign = "left";
}

function handleMenuKey(code) {
  if (gameOver && code === "KeyR") { startGame(mode); return; }
  if (mode === null || gameOver) {
    if (mode === null) {
      if (code === "KeyA") { sel1 = (sel1 + CHAR_KEYS.length - 1) % CHAR_KEYS.length; blip(300, 0.04, 0.03); }
      if (code === "KeyD") { sel1 = (sel1 + 1) % CHAR_KEYS.length; blip(300, 0.04, 0.03); }
      if (code === "ArrowLeft") { sel2 = (sel2 + CHAR_KEYS.length - 1) % CHAR_KEYS.length; blip(260, 0.04, 0.03); }
      if (code === "ArrowRight") { sel2 = (sel2 + 1) % CHAR_KEYS.length; blip(260, 0.04, 0.03); }
    }
    if (code === "Digit1" || code === "Numpad1") startGame(1);
    if (code === "Digit2" || code === "Numpad2") startGame(2);
  }
}

/* ---------- background ---------- */
const stars = [];
for (let i = 0; i < 40; i++) stars.push({ x: Math.random() * W, y: Math.random() * 90, tw: Math.random() * 6.28 });
const clouds = [
  { x: 40, y: 60, w: 70 }, { x: 200, y: 40, w: 90 }, { x: 350, y: 72, w: 60 }, { x: 120, y: 100, w: 50 },
];

function drawBackground(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#1a1030"); g.addColorStop(0.45, "#4a1e50"); g.addColorStop(0.75, "#a03a52"); g.addColorStop(1, "#e07a3f");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  /* stars */
  for (const s of stars) {
    const a = 0.35 + 0.3 * Math.sin(t * 2 + s.tw);
    ctx.fillStyle = `rgba(255,240,220,${a.toFixed(2)})`;
    ctx.fillRect(Math.round(s.x), Math.round(s.y), 1, 1);
  }
  /* sun */
  ctx.fillStyle = "#ffcf6f";
  ctx.beginPath(); ctx.arc(240, 218, 46, 0, 7); ctx.fill();
  ctx.fillStyle = "#ffb347";
  ctx.beginPath(); ctx.arc(240, 218, 38, 0, 7); ctx.fill();
  /* clouds */
  ctx.fillStyle = "rgba(255,190,140,0.25)";
  for (const c of clouds) {
    const cx = (c.x + t * 4) % (W + 120) - 60;
    ctx.fillRect(Math.round(cx), c.y, c.w, 6);
    ctx.fillRect(Math.round(cx + 8), c.y - 4, c.w - 20, 4);
  }
  /* distant hills */
  ctx.fillStyle = "#2a1230";
  ctx.beginPath(); ctx.moveTo(0, 240);
  for (let x = 0; x <= W; x += 40) ctx.lineTo(x, 232 + 8 * Math.sin(x * 0.021 + 1.2));
  ctx.lineTo(W, 270); ctx.lineTo(0, 270); ctx.fill();
}

function drawPlatform(p, main) {
  const w = p.x1 - p.x0;
  /* dirt body */
  ctx.fillStyle = "#4a2c28";
  ctx.fillRect(p.x0, p.y, w, main ? 46 : 10);
  if (main) {
    ctx.fillStyle = "#3a2020";
    ctx.beginPath();
    ctx.moveTo(p.x0 + 4, p.y + 46); ctx.lineTo(p.x1 - 4, p.y + 46);
    ctx.lineTo(p.x1 - 30, p.y + 70); ctx.lineTo(p.x0 + 30, p.y + 70); ctx.fill();
    /* hanging vines/rocks */
    ctx.fillStyle = "#2c1818";
    ctx.fillRect(p.x0 + 40, p.y + 50, 6, 12);
    ctx.fillRect(p.x1 - 60, p.y + 48, 6, 16);
  }
  /* grass top */
  ctx.fillStyle = "#5aa832"; ctx.fillRect(p.x0, p.y - 3, w, 6);
  ctx.fillStyle = "#79c94a"; ctx.fillRect(p.x0, p.y - 3, w, 3);
  ctx.fillStyle = "#79c94a";
  for (let x = p.x0; x < p.x1; x += 7) ctx.fillRect(x, p.y - 5, 2, 2);
}

/* ---------- HUD ---------- */
function drawHUD() {
  ctx.fillStyle = "rgba(10,6,18,0.78)";
  ctx.fillRect(0, H - 34, W, 34);
  ctx.fillStyle = "#3c2c50"; ctx.fillRect(0, H - 34, W, 1);
  for (const [f, xi] of [[p1, 10], [p2, W - 130]]) {
    if (!f) continue;
    /* portrait: head crop from idle frame 0 */
    const idle = CHARS[f.chKey].sprites.idle;
    const idleImg = sheetFor(f.chKey, "idle");
    ctx.save();
    ctx.translate(xi, H - 30);
    ctx.fillStyle = "rgba(60,44,80,0.9)"; ctx.fillRect(0, 0, 26, 26);
    ctx.drawImage(idleImg, 8, 2, 40, 40, 1, 1, 24, 24);
    ctx.strokeStyle = "#6b5386"; ctx.strokeRect(0.5, 0.5, 25, 25);
    ctx.restore();
    /* name */
    ctx.font = "6px monospace"; ctx.fillStyle = "#cbb8e8";
    ctx.fillText(f.name, xi + 30, H - 24);
    /* damage */
    const d = Math.floor(f.dmg);
    const col = d < 50 ? "#f5f2ff" : d < 100 ? "#ffd23f" : d < 150 ? "#ff8c3f" : "#ff4b3f";
    ctx.font = "bold 13px monospace"; ctx.fillStyle = col;
    ctx.fillText(d + "%", xi + 30, H - 11);
    /* stocks */
    for (let s = 0; s < f.stocks; s++) {
      ctx.fillStyle = f.tinted ? "#b46bff" : "#ffd23f";
      ctx.fillRect(xi + 78 + s * 9, H - 20, 6, 6);
      ctx.fillStyle = "#e8e2f5";
      ctx.fillRect(xi + 79 + s * 9, H - 22, 4, 2); /* plume */
    }
  }
}

/* ---------- gamepad frame poll + pad menu ---------- */
let padFrame = [null, null];
function pollPads() {
  padFrame[0] = padEdges(0);
  padFrame[1] = padEdges(1);
  for (const i of [0, 1]) {
    const pe = padFrame[i];
    if (!pe) continue;
    if (mode === null) {
      /* pads pick fighters + start */
      const delta = (pe.rEdge ? 1 : 0) - (pe.lEdge ? 1 : 0);
      if (delta) {
        if (i === 0) sel1 = (sel1 + delta + CHAR_KEYS.length) % CHAR_KEYS.length;
        else sel2 = (sel2 + delta + CHAR_KEYS.length) % CHAR_KEYS.length;
        blip(300, 0.04, 0.03);
      }
      if (pe.aEdge) startGame(1);
      else if (pe.xEdge) startGame(2);
    } else if (gameOver && pe.aEdge) {
      startGame(mode);
    }
  }
}

/* ---------- banners ---------- */
function drawBanner(text, sub) {
  ctx.fillStyle = "rgba(10,6,18,0.7)"; ctx.fillRect(0, 96, W, 62);
  ctx.fillStyle = "#ffd23f"; ctx.font = "bold 20px monospace"; ctx.textAlign = "center";
  ctx.fillText(text, W / 2, 124);
  ctx.fillStyle = "#cbb8e8"; ctx.font = "9px monospace";
  ctx.fillText(sub, W / 2, 142);
  ctx.textAlign = "left";
}

/* ---------- main loop ---------- */
let last = performance.now(), tGlobal = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.033, (now - last) / 1000); last = now;
  tGlobal += dt;
  pollPads();
  if (hitstop > 0) { hitstop -= dt; dt = 0; }

  ctx.save();
  if (shake > 0) { shake = Math.max(0, shake - 30 * (dt || 0.016)); ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); }

  drawBackground(tGlobal);
  drawPlatform(MAIN, true);
  for (const l of LEDGES) drawPlatform(l, false);

  if (mode) {
    if (!gameOver) {
      p1.update(dt, p2); p2.update(dt, p1);
    } else {
      gameOverT += dt;
      /* loser plays death anim lying at center */
      const loser = p1.stocks <= 0 ? p1 : p2;
      loser.animT += dt;
    }
    /* draw order: particles behind, fighters, particles front */
    for (const f of [p1, p2]) f.draw(ctx);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt; p.vy += 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      ctx.fillStyle = p.color; ctx.fillRect(Math.round(p.x), Math.round(p.y), p.s, p.s);
    }
    drawHUD();
    if (gameOver) {
      const winner = p1.stocks <= 0 ? p2 : p1;
      drawBanner(winner.name + " WINS!", "press R to rematch");
      if (gameOverT < 1.2) { const loser = p1.stocks <= 0 ? p1 : p2; loser.draw(ctx); }
    }
  } else {
    drawBackground(tGlobal);
    drawPlatform(MAIN, true);
    for (const l of LEDGES) drawPlatform(l, false);
    drawCharSelect();
  }

  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${(flash * 0.9).toFixed(2)})`;
    ctx.fillRect(0, 0, W, H);
    flash = Math.max(0, flash - dt * 2.4);
  }
  ctx.restore();
}
requestAnimationFrame(frame);
window.__kb = { get mode() { return mode; }, get gameOver() { return gameOver; }, get fc() { return window.__fc || 0; }, get hud() { return window.__hud || 0; } };
})();

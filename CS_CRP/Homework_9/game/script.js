"use strict";

/* ============================================================
   Monsoon Mango Catch – Homework 6
   Catch falling mangoes, dodge stones. Everything is drawn on a
   <canvas>; sounds are generated with the Web Audio API.
   ============================================================ */

// ---------- Canvas ----------
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width;   // 480: the game always calculates in this size;
const H = canvas.height;  // 720: CSS scales it to fit the screen

// ---------- Screens ----------
const $ = (id) => document.getElementById(id);
const screens = { menu: $("menu"), paused: $("paused"), over: $("over") };

// ---------- Constants ----------
const STORAGE_KEY = "mangoCatch.v1";
const BASKET_W = 96, BASKET_H = 40, BASKET_Y = H - 78;
const BASKET_SPEED = 560;      // px per second with the keyboard
const START_LIVES = 3;
const LEVEL_SECONDS = 15;      // speed up every 15 seconds
const MAX_DT = 0.05;           // never simulate more than 50 ms in one frame

const TYPES = {
  mango:  { r: 18, points: 10, good: true },
  golden: { r: 16, points: 50, good: true },
  stone:  { r: 17, points: 0,  good: false },
};

// ---------- State ----------
let state = "menu";            // "menu" | "playing" | "paused" | "over"
let save = loadSave();
const basket = { x: W / 2, targetX: W / 2, squash: 0 };
let items = [], particles = [], popups = [];
let score = 0, lives = START_LIVES, combo = 0, level = 1;
let elapsed = 0, spawnTimer = 0, shake = 0, flash = 0;
const keys = { left: false, right: false };
let lastTime = performance.now();

// Background decoration
const rain = Array.from({ length: 70 }, () => ({
  x: Math.random() * W, y: Math.random() * H,
  len: 8 + Math.random() * 14, speed: 380 + Math.random() * 260,
}));
const clouds = Array.from({ length: 4 }, (_, i) => ({
  x: i * 140 + Math.random() * 60, y: 50 + Math.random() * 130,
  s: 0.7 + Math.random() * 0.6, speed: 6 + Math.random() * 10,
}));

// ---------- Helpers ----------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

// ============================================================
// STORAGE: high score, mute setting, games played
// ============================================================
function defaultSave() { return { highScore: 0, muted: false, gamesPlayed: 0 }; }

function loadSave() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSave();
    const d = JSON.parse(raw);
    // Validate every field: broken or edited data must never crash the game
    return {
      highScore: Number.isFinite(d.highScore) && d.highScore >= 0 ? Math.floor(d.highScore) : 0,
      muted: d.muted === true,
      gamesPlayed: Number.isFinite(d.gamesPlayed) && d.gamesPlayed >= 0 ? Math.floor(d.gamesPlayed) : 0,
    };
  } catch (e) {
    return defaultSave();      // not JSON, null, or storage blocked
  }
}

function writeSave() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(save)); } catch (e) { /* storage blocked */ }
}

function resetData() {
  if (!confirm("Delete your high score and settings?")) return;
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  save = defaultSave();
  updateMuteBtn();
  updateMenuText();
}

// ============================================================
// SOUND: generated with the Web Audio API (no sound files)
// ============================================================
let audioCtx = null;

function getAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

// One short beep: frequency, length, wave shape, volume, optional slide, delay
function tone(freq, duration, type = "sine", volume = 0.15, slideTo = null, delay = 0) {
  if (save.muted) return;
  const ac = getAudio();
  if (!ac) return;
  const t = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

const sfx = {
  catch(c) { tone(520 + Math.min(c, 10) * 40, 0.12, "triangle", 0.15); },  // pitch rises with combo
  golden() { tone(660, 0.1, "triangle"); tone(880, 0.1, "triangle", 0.15, null, 0.08); tone(1320, 0.2, "triangle", 0.15, null, 0.16); },
  hit()    { tone(180, 0.3, "sawtooth", 0.18, 60); },
  miss()   { tone(300, 0.15, "sine", 0.08, 200); },
  level()  { tone(500, 0.1, "square", 0.07); tone(750, 0.15, "square", 0.07, null, 0.1); },
  start()  { tone(440, 0.08, "triangle"); tone(660, 0.12, "triangle", 0.15, null, 0.08); },
  over()   { tone(400, 0.25, "square", 0.1, 300); tone(300, 0.25, "square", 0.1, 200, 0.25); tone(200, 0.5, "square", 0.1, 90, 0.5); },
  click()  { tone(700, 0.05, "square", 0.06); },
};

function toggleMute() {
  save.muted = !save.muted;
  writeSave();
  updateMuteBtn();
  sfx.click();
}

// ============================================================
// GAME STATES: menu → playing ⇄ paused → over → playing/menu
// ============================================================
function showScreen(name) {
  for (const key in screens) screens[key].classList.toggle("hidden", key !== name);
  $("pauseBtn").classList.toggle("hidden", state !== "playing");
}

function startGame() {
  if (state === "playing") return;     // guard: double clicks start only one game
  items = []; particles = []; popups = [];
  score = 0; lives = START_LIVES; combo = 0; level = 1;
  elapsed = 0; spawnTimer = 0.6; shake = 0; flash = 0;
  basket.x = basket.targetX = W / 2;
  keys.left = keys.right = false;
  state = "playing";
  lastTime = performance.now();
  showScreen(null);
  sfx.start();
}

function pauseGame() {
  if (state !== "playing") return;
  state = "paused";
  keys.left = keys.right = false;
  showScreen("paused");
}

function resumeGame() {
  if (state !== "paused") return;
  state = "playing";
  lastTime = performance.now();        // no time jump after a pause
  showScreen(null);
}

function quitToMenu() {
  state = "menu";
  items = []; particles = []; popups = [];
  updateMenuText();
  showScreen("menu");
}

function gameOver() {
  state = "over";
  save.gamesPlayed++;
  const newBest = score > save.highScore;
  if (newBest) save.highScore = score;
  writeSave();
  sfx.over();
  $("finalScore").textContent = score;
  $("overBest").textContent = newBest ? "🏆 New high score!" : `Best: ${save.highScore}`;
  $("overBest").classList.toggle("new-best", newBest);
  showScreen("over");
}

function updateMenuText() {
  $("menuBest").textContent = save.highScore > 0
    ? `Best: ${save.highScore} · Games played: ${save.gamesPlayed}`
    : "No high score yet. Be the first!";
}

function updateMuteBtn() { $("muteBtn").textContent = save.muted ? "🔇" : "🔊"; }

// ============================================================
// GAME LOGIC
// ============================================================
function spawnItem() {
  const roll = Math.random();
  const stoneChance = Math.min(0.18 + level * 0.03, 0.4);
  const type = roll < 0.06 ? "golden" : roll < 0.06 + stoneChance ? "stone" : "mango";
  const r = TYPES[type].r;
  items.push({
    type, r,
    x: rand(r, W - r), y: -r,
    vy: 160 + level * 22 + Math.random() * 60,
    rot: Math.random() * 6.28, spin: rand(-1.5, 1.5), wobble: Math.random() * 6.28,
  });
}

function onCatch(it) {
  if (it.type === "stone") {
    lives--;
    combo = 0;
    shake = 12;
    flash = 0.35;
    sfx.hit();
    burst(it.x, it.y, "#9aa0a6", 14);
    popup(it.x, it.y - 20, "-1 ♥", "#ff6b6b");
    if (lives <= 0) gameOver();
    return;
  }
  combo++;
  const mult = 1 + Math.floor(combo / 5);
  const pts = TYPES[it.type].points * mult;
  score += pts;
  basket.squash = 1;
  if (it.type === "golden") sfx.golden(); else sfx.catch(combo);
  burst(it.x, BASKET_Y - 20, it.type === "golden" ? "#ffe066" : "#ffb627", it.type === "golden" ? 24 : 10);
  popup(it.x, BASKET_Y - 40, "+" + pts + (mult > 1 ? "  x" + mult : ""), it.type === "golden" ? "#fff3a0" : "#ffe08a");
}

function onMiss(it) {
  if (combo >= 5) popup(W / 2, H / 2, "Combo lost", "#9fb3c8");
  combo = 0;
  sfx.miss();
  popup(it.x, H - 30, "miss", "#9fb3c8");
}

function update(dt) {
  elapsed += dt;

  // Level up every LEVEL_SECONDS
  const newLevel = 1 + Math.floor(elapsed / LEVEL_SECONDS);
  if (newLevel > level) {
    level = newLevel;
    popup(W / 2, H / 2 - 40, "Faster!", "#6ee7b7");
    sfx.level();
  }

  // Basket: keyboard moves the target, the basket glides toward it
  const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
  basket.targetX += dir * BASKET_SPEED * dt;
  basket.targetX = clamp(basket.targetX, BASKET_W / 2, W - BASKET_W / 2);
  basket.x += (basket.targetX - basket.x) * Math.min(1, dt * 18);
  basket.squash = Math.max(0, basket.squash - dt * 5);

  // Spawning
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnItem();
    spawnTimer = Math.max(0.35, 1.0 - level * 0.07) * rand(0.7, 1.3);
  }

  // Falling objects: move, then check catch or miss
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    it.y += it.vy * dt;
    it.rot += it.spin * dt;
    it.wobble += dt * 4;

    const inBasketBand = it.y + it.r > BASKET_Y - BASKET_H / 2 && it.y - it.r < BASKET_Y + BASKET_H / 2;
    const overBasket = Math.abs(it.x - basket.x) < BASKET_W / 2 + it.r * 0.4;
    if (inBasketBand && overBasket) {
      items.splice(i, 1);
      onCatch(it);
      if (state !== "playing") return;     // the game ended on this catch
      continue;
    }
    if (it.y - it.r > H) {
      items.splice(i, 1);
      if (TYPES[it.type].good) onMiss(it);
    }
  }

  updateEffects(dt);
}

// ============================================================
// EFFECTS: particles, floating text, shake, red flash
// ============================================================
function burst(x, y, color, count) {
  for (let i = 0; i < count; i++) {
    particles.push({ x, y, vx: rand(-160, 160), vy: rand(-260, -60), life: rand(0.4, 0.8), max: 0.8, size: rand(2, 5), color });
  }
  if (particles.length > 300) particles.splice(0, particles.length - 300);   // keep it fast
}

function popup(x, y, text, color) { popups.push({ x, y, text, color, life: 1 }); }

function updateEffects(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.vy += 600 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    popups[i].y -= 50 * dt;
    popups[i].life -= dt;
    if (popups[i].life <= 0) popups.splice(i, 1);
  }
  shake = Math.max(0, shake - dt * 40);
  flash = Math.max(0, flash - dt);
}

function updateBackground(dt) {
  for (const d of rain) {
    d.y += d.speed * dt;
    d.x -= d.speed * 0.15 * dt;
    if (d.y > H) { d.y = -d.len; d.x = Math.random() * (W + 60); }
  }
  for (const c of clouds) {
    c.x += c.speed * dt;
    if (c.x > W + 100) c.x = -120;
  }
}

// ============================================================
// DRAWING
// ============================================================
function drawBackground() {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#1b2a49");
  sky.addColorStop(0.6, "#3b5b7a");
  sky.addColorStop(1, "#5c7f8f");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
  for (const c of clouds) {
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, 60 * c.s, 22 * c.s, 0, 0, Math.PI * 2);
    ctx.ellipse(c.x + 35 * c.s, c.y - 12 * c.s, 40 * c.s, 20 * c.s, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mango-orchard hills
  ctx.fillStyle = "#24443a";
  ctx.beginPath();
  ctx.moveTo(0, H - 130);
  ctx.quadraticCurveTo(W * 0.3, H - 210, W * 0.6, H - 140);
  ctx.quadraticCurveTo(W * 0.85, H - 90, W, H - 160);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.fill();

  ctx.fillStyle = "#2f5d3a";
  ctx.fillRect(0, H - 40, W, 40);
}

function drawRain() {
  ctx.strokeStyle = "rgba(180, 210, 255, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (const d of rain) {
    ctx.moveTo(d.x, d.y);
    ctx.lineTo(d.x - d.len * 0.15, d.y + d.len);
  }
  ctx.stroke();
}

function drawMango(it, golden) {
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(it.rot * 0.3 + Math.sin(it.wobble) * 0.2);
  if (golden) { ctx.shadowColor = "#fff3a0"; ctx.shadowBlur = 20; }
  const g = ctx.createRadialGradient(-it.r * 0.4, -it.r * 0.4, 2, 0, 0, it.r * 1.3);
  g.addColorStop(0, golden ? "#fffbe0" : "#ffe08a");
  g.addColorStop(0.5, golden ? "#ffd700" : "#ffb627");
  g.addColorStop(1, golden ? "#e0a800" : "#f0772f");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(0, 0, it.r * 0.85, it.r * 1.05, 0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#5d4037";                       // stem
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -it.r);
  ctx.lineTo(it.r * 0.1, -it.r * 1.3);
  ctx.stroke();
  ctx.fillStyle = "#4caf50";                         // leaf
  ctx.beginPath();
  ctx.ellipse(it.r * 0.4, -it.r * 1.1, it.r * 0.45, it.r * 0.18, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawStone(it) {
  ctx.save();
  ctx.translate(it.x, it.y);
  ctx.rotate(it.rot);
  ctx.shadowColor = "rgba(255, 80, 80, 0.7)";       // red glow = danger
  ctx.shadowBlur = 10;
  ctx.fillStyle = "#6b7280";
  ctx.beginPath();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const rr = it.r * (0.8 + 0.2 * Math.sin(i * 2.7));
    ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#374151";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
  ctx.beginPath();
  ctx.ellipse(-it.r * 0.3, -it.r * 0.3, it.r * 0.25, it.r * 0.15, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBasket() {
  const s = basket.squash;                          // squashes for a moment after a catch
  const w = BASKET_W * (1 + 0.12 * s);
  const h = BASKET_H * (1 - 0.15 * s);
  ctx.save();
  ctx.translate(basket.x, BASKET_Y);

  ctx.fillStyle = "rgba(0, 0, 0, 0.25)";           // shadow
  ctx.beginPath();
  ctx.ellipse(0, h / 2 + 10, w * 0.5, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#a0522d";                       // woven body
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, -h / 2);
  ctx.lineTo(w * 0.38, h / 2);
  ctx.lineTo(-w * 0.38, h / 2);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = "#7a3b1c";                     // weave lines
  ctx.lineWidth = 2;
  for (let i = 1; i < 3; i++) {
    const y = -h / 2 + (h / 3) * i;
    const half = w / 2 - (w * 0.12) * (i / 3);
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(half, y);
    ctx.stroke();
  }
  for (let i = -2; i <= 2; i++) {
    ctx.beginPath();
    ctx.moveTo(i * w * 0.18, -h / 2);
    ctx.lineTo(i * w * 0.14, h / 2);
    ctx.stroke();
  }

  ctx.fillStyle = "#cd853f";                       // rim
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-w / 2 - 4, -h / 2 - 6, w + 8, 10, 5);
  else ctx.rect(-w / 2 - 4, -h / 2 - 6, w + 8, 10);
  ctx.fill();
  ctx.restore();
}

function drawHeart(x, y, size, filled) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 10;
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.bezierCurveTo(-12, 0, -8, -10, 0, -4);
  ctx.bezierCurveTo(8, -10, 12, 0, 0, 8);
  ctx.closePath();
  if (filled) { ctx.fillStyle = "#ff5a6e"; ctx.fill(); }
  else { ctx.strokeStyle = "rgba(255, 255, 255, 0.5)"; ctx.lineWidth = 2 / s; ctx.stroke(); }
  ctx.restore();
}

function drawEffects() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 22px Trebuchet MS, sans-serif";
  for (const t of popups) {
    ctx.globalAlpha = Math.max(0, t.life);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.x, t.y);
  }
  ctx.globalAlpha = 1;
}

function drawHud() {
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#fff8e7";
  ctx.font = "bold 30px Trebuchet MS, sans-serif";
  ctx.fillText(score, 18, 16);
  ctx.font = "14px Trebuchet MS, sans-serif";
  ctx.fillStyle = "rgba(255, 248, 231, 0.7)";
  ctx.fillText(`BEST ${Math.max(save.highScore, score)} · LV ${level}`, 18, 52);
  for (let i = 0; i < START_LIVES; i++) drawHeart(28 + i * 28, 88, 11, i < lives);
  if (combo >= 5) {
    ctx.textAlign = "center";
    ctx.font = "bold 20px Trebuchet MS, sans-serif";
    ctx.fillStyle = "#ffb627";
    ctx.fillText(`COMBO x${1 + Math.floor(combo / 5)}`, W / 2, 22);
  }
}

function draw() {
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  drawBackground();
  drawRain();
  for (const it of items) {
    if (it.type === "stone") drawStone(it); else drawMango(it, it.type === "golden");
  }
  drawBasket();
  drawEffects();
  ctx.restore();
  if (flash > 0) {
    ctx.fillStyle = `rgba(255, 60, 60, ${flash})`;
    ctx.fillRect(0, 0, W, H);
  }
  if (state !== "menu") drawHud();
}

// ============================================================
// MAIN LOOP
// ============================================================
function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, MAX_DT);   // cap: no huge jumps
  lastTime = now;
  updateBackground(dt);
  if (state === "playing") update(dt);
  draw();
  requestAnimationFrame(frame);
}

// ============================================================
// INPUT
// ============================================================
// Screen pixels → game units, so it still works after resizing
function pointerToGameX(e) {
  const rect = canvas.getBoundingClientRect();
  return (e.clientX - rect.left) * (W / rect.width);
}
canvas.addEventListener("pointermove", (e) => { if (state === "playing") basket.targetX = pointerToGameX(e); });
canvas.addEventListener("pointerdown", (e) => { if (state === "playing") basket.targetX = pointerToGameX(e); });

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (k === "arrowleft" || k === "a") { keys.left = true; e.preventDefault(); return; }
  if (k === "arrowright" || k === "d") { keys.right = true; e.preventDefault(); return; }
  if (e.repeat) return;                              // holding a key must not toggle again
  if (k === "p" || k === "escape") {
    if (state === "playing") pauseGame(); else if (state === "paused") resumeGame();
  } else if (k === "m") {
    toggleMute();
  } else if (k === " " || k === "enter") {
    e.preventDefault();                              // stops a focused button being "clicked" too
    if (state === "menu" || state === "over") startGame();
    else if (state === "paused") resumeGame();
  }
});
window.addEventListener("keyup", (e) => {
  const k = e.key.toLowerCase();
  if (k === "arrowleft" || k === "a") keys.left = false;
  if (k === "arrowright" || k === "d") keys.right = false;
});

// Switching tab or window: pause and release keys
document.addEventListener("visibilitychange", () => { if (document.hidden) pauseGame(); });
window.addEventListener("blur", () => { keys.left = keys.right = false; pauseGame(); });

// Buttons lose focus after a click, so Space can't press them by accident later
function onClick(id, fn) {
  $(id).addEventListener("click", (e) => { e.currentTarget.blur(); fn(); });
}
onClick("startBtn", startGame);
onClick("againBtn", startGame);
onClick("resumeBtn", resumeGame);
onClick("quitBtn", quitToMenu);
onClick("menuBtn", quitToMenu);
onClick("resetBtn", resetData);
onClick("muteBtn", toggleMute);
onClick("pauseBtn", pauseGame);

// ---------- Start ----------
updateMuteBtn();
updateMenuText();
showScreen("menu");
requestAnimationFrame(frame);
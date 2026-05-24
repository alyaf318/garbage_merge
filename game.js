'use strict';

// ── Constants (desktop defaults; overridden in init() for mobile) ──────────
let CANVAS_W   = 400;
let CANVAS_H   = 550;
let WALL_T     = 30;            // wall thickness
let FLOOR_Y    = 550;           // floor at bottom of canvas
let DANGER_Y   = 60;            // danger line (above this = game over)
let DROP_Y     = 30;            // y where current nut is shown
const MAX_SPAWN  = 4;           // only levels 0‥3 are auto-spawned (0-indexed)
const MERGE_DELAY = 50;         // ms before processing merges

// ── Character definitions ──────────────────────────────────────────────────
const NUT_TYPES = [
  { name: 'Screw',        nameRu: 'Шуруп',               r: 15,  color: '#8A8A8A',
    desc: 'Шуруп, который тебе положили дополнительно в комплект для сборки стола, но он так и не пригодился.' },
  { name: 'Gum',          nameRu: 'Жвачка',              r: 23,  color: '#E87AA0',
    desc: 'Фруктовая жвачка, которая потеряла вкус за первые 30 секунд.' },
  { name: 'Receipt',      nameRu: 'Смятый чек',          r: 32,  color: '#D8D0C0',
    desc: 'Чек, который по ошибке попросил(а) распечатать на кассе в супермаркете.' },
  { name: 'Tin Can',      nameRu: 'Консервная банка',    r: 42,  color: '#A0A8B8',
    desc: 'Консервированная фасоль, которая немного вздулась, и теперь страшно её есть.' },
  { name: 'Coffee Lid',   nameRu: 'Крышка от кофе',     r: 53,  color: '#E8E0C8',
    desc: 'Крышка от кофе, который взял(а) в кофейне, чтобы выпить в парке, но в итоге пил(а) дома.' },
  { name: 'Apple Core',   nameRu: 'Огрызок яблока',     r: 65,  color: '#C84040',
    desc: 'Просто яблоко, оказавшееся на вкус как картошка.' },
  { name: 'Wire Ball',    nameRu: 'Комок из проводов',  r: 78,  color: '#505050',
    desc: 'Наушники и зарядки, которые так и не удалось распутать.' },
  { name: 'Trash Bag',    nameRu: 'Мусорный пакет',     r: 92,  color: '#304838',
    desc: 'Пакет с вещами, которые заляпал(а) соусом и не смог(ла) отстирать.' },
  { name: 'Old Ball',     nameRu: 'Мяч',                r: 107, color: '#C8C0A8',
    desc: 'Старый мяч, найденный при генеральной уборке.' },
  { name: 'Trash Monster',nameRu: 'Мусорный монстр!',   r: 124, color: '#3A3A3A',
    desc: 'Финальный босс.' },
];

// ── Character images ───────────────────────────────────────────────────────
const CHAR_IMAGES = NUT_TYPES.map((_, i) => {
  const img = new Image();
  img.src = `assets/char_${i + 1}.png`;
  return img;
});

// ── Background image ───────────────────────────────────────────────────────
const bgImage = new Image();
bgImage.src = 'assets/background.png';

// Score per merge = (level+1)^2
const mergeScore = (level) => (level + 1) * (level + 1);

// ── Matter.js aliases ──────────────────────────────────────────────────────
const { Engine, Render: MRender, Runner, Bodies, Body, Composite, Events, World } = Matter;

// ── Game state ─────────────────────────────────────────────────────────────
let engine, canvas, ctx, nextCanvas, nextCtx;
let currentLevel, nextLevel;
let mouseX;
let canDrop      = true;
let gameOver     = false;
let score        = 0;
let bestScore    = parseInt(localStorage.getItem('trashMerge_best') || '0');
let mergeQueue   = [];
let activeBodies = new Set();  // all nut physics bodies
let dangerFrames = {};         // bodyId → frames above danger line
let dangerGlow   = 0;          // smoothed 0-1 intensity for edge glow
let animFrameId  = null;

// ── Responsive dimensions ──────────────────────────────────────────────────
function getGameDimensions() {
  if (window.innerWidth < 600) {
    const topBar = document.getElementById('top-bar');
    const topH   = topBar ? topBar.offsetHeight : 60;
    return { w: window.innerWidth, h: window.innerHeight - topH, wallT: 30 };
  }
  return { w: 400, h: 550, wallT: 30 };
}

// ── Init ───────────────────────────────────────────────────────────────────
function init() {
  canvas    = document.getElementById('game-canvas');
  ctx       = canvas.getContext('2d');
  nextCanvas = document.getElementById('next-canvas');
  nextCtx    = nextCanvas.getContext('2d');

  // ── Responsive canvas size ─────────────────────────────────────────────────
  const dims = getGameDimensions();
  CANVAS_W = dims.w;
  CANVAS_H = dims.h;
  WALL_T   = dims.wallT;
  FLOOR_Y  = CANVAS_H - WALL_T;
  DANGER_Y = Math.round(CANVAS_H * 0.11);
  DROP_Y   = Math.round(CANVAS_H * 0.055);

  // ── Retina / high-DPI support ──────────────────────────────────────────────
  const dpr = window.devicePixelRatio || 1;

  // Main canvas: physical buffer = logical size × dpr
  canvas.width  = CANVAS_W * dpr;
  canvas.height = CANVAS_H * dpr;
  canvas.style.width  = CANVAS_W + 'px';
  canvas.style.height = CANVAS_H + 'px';
  ctx.scale(dpr, dpr);   // all draw calls stay in logical pixels

  // Next-preview canvas
  nextCanvas.width  = 44 * dpr;
  nextCanvas.height = 44 * dpr;
  nextCanvas.style.width  = '44px';
  nextCanvas.style.height = '44px';
  nextCtx.scale(dpr, dpr);
  // ──────────────────────────────────────────────────────────────────────────

  mouseX = CANVAS_W / 2;

  engine = Engine.create({ gravity: { y: 2 } });

  buildWalls();
  Events.on(engine, 'collisionStart',  onCollision);
  Events.on(engine, 'collisionActive', onCollision); // catches slow-settling contacts

  score    = 0;
  gameOver = false;
  canDrop  = true;
  mergeQueue  = [];
  activeBodies = new Set();
  dangerFrames = {};
  dangerGlow   = 0;

  document.getElementById('score').textContent = '0';
  document.getElementById('gameover-overlay').classList.add('hidden');

  currentLevel = randomLevel();
  nextLevel    = randomLevel();
  renderNextPreview();

  lastTime = 0;  // reset so first frame uses a safe delta
  animFrameId = requestAnimationFrame(loop);
}

function randomLevel() {
  return Math.floor(Math.random() * MAX_SPAWN);
}

// ── Walls ──────────────────────────────────────────────────────────────────
function buildWalls() {
  const opts = { isStatic: true, label: 'wall', friction: 0.3, restitution: 0.1 };
  const hw = WALL_T / 2;
  // left wall
  const left   = Bodies.rectangle(hw, CANVAS_H / 2, WALL_T, CANVAS_H, opts);
  // right wall
  const right  = Bodies.rectangle(CANVAS_W - hw, CANVAS_H / 2, WALL_T, CANVAS_H, opts);
  // floor
  const floor  = Bodies.rectangle(CANVAS_W / 2, FLOOR_Y + hw, CANVAS_W, WALL_T, opts);
  Composite.add(engine.world, [left, right, floor]);
}

// ── Spawn a nut ────────────────────────────────────────────────────────────
function spawnNut(x, y, level) {
  const nut = NUT_TYPES[level];
  const clampedX = Math.max(WALL_T + nut.r + 2, Math.min(CANVAS_W - WALL_T - nut.r - 2, x));

  const body = Bodies.circle(clampedX, y, nut.r, {
    restitution:  0.25,
    friction:     0.6,
    frictionAir:  0.008,
    density:      0.002,
    label: 'nut',
  });
  body.nutLevel  = level;
  body.merged    = false;
  body.spawnTime = Date.now();

  Composite.add(engine.world, body);
  activeBodies.add(body);
  return body;
}

// ── Collision → merge queue ────────────────────────────────────────────────
function onCollision(event) {
  for (const pair of event.pairs) {
    const { bodyA, bodyB } = pair;
    if (
      bodyA.label === 'nut' && bodyB.label === 'nut' &&
      bodyA.nutLevel === bodyB.nutLevel &&
      !bodyA.merged && !bodyB.merged &&
      bodyA.nutLevel < NUT_TYPES.length - 1
    ) {
      bodyA.merged = true;
      bodyB.merged = true;
      mergeQueue.push({ bodyA, bodyB, time: Date.now() });
    }
  }
}

// ── Process merge queue (deferred) ────────────────────────────────────────
function processMerges() {
  const now = Date.now();
  const remaining = [];

  for (const item of mergeQueue) {
    if (now - item.time < MERGE_DELAY) { remaining.push(item); continue; }

    const { bodyA, bodyB } = item;

    // safety: skip if either body was already removed by an earlier merge
    if (!activeBodies.has(bodyA) || !activeBodies.has(bodyB)) continue;
    const mx = (bodyA.position.x + bodyB.position.x) / 2;
    const my = (bodyA.position.y + bodyB.position.y) / 2;
    const newLevel = bodyA.nutLevel + 1;

    Composite.remove(engine.world, bodyA);
    Composite.remove(engine.world, bodyB);
    activeBodies.delete(bodyA);
    activeBodies.delete(bodyB);
    delete dangerFrames[bodyA.id];
    delete dangerFrames[bodyB.id];

    spawnNut(mx, my, newLevel);

    score += mergeScore(newLevel);
    document.getElementById('score').textContent = score;

    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem('trashMerge_best', bestScore);
    }
  }
  mergeQueue = remaining;
}

// ── Drop current nut ───────────────────────────────────────────────────────
function dropNut() {
  if (!canDrop || gameOver) return;
  canDrop = false;
  spawnNut(mouseX, DROP_Y, currentLevel);

  // advance to next
  setTimeout(() => {
    if (!gameOver) {
      currentLevel = nextLevel;
      nextLevel    = randomLevel();
      renderNextPreview();
      canDrop = true;
    }
  }, 500);
}

// ── Game over check ────────────────────────────────────────────────────────
function checkGameOver() {
  for (const body of activeBodies) {
    if (body.merged) continue;
    const top = body.position.y - body.circleRadius;
    if (top < DANGER_Y) {
      dangerFrames[body.id] = (dangerFrames[body.id] || 0) + 1;
      if (dangerFrames[body.id] > 90 && Date.now() - body.spawnTime > 1500) {
        triggerGameOver();
        return;
      }
    } else {
      dangerFrames[body.id] = 0;
    }
  }
}

function triggerGameOver() {
  gameOver = true;
  canDrop  = false;
  document.getElementById('final-score').textContent = score;
  document.getElementById('best-score-display').textContent = bestScore;
  document.getElementById('gameover-overlay').classList.remove('hidden');
}

// ── Drawing ────────────────────────────────────────────────────────────────
function drawBackground() {
  ctx.fillStyle = '#161616';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  // container walls
  ctx.fillStyle = '#2A2A2A';
  ctx.fillRect(0, 0, WALL_T, CANVAS_H);
  ctx.fillRect(CANVAS_W - WALL_T, 0, WALL_T, CANVAS_H);
  ctx.fillRect(0, CANVAS_H - WALL_T, CANVAS_W, WALL_T);

  // inner play area
  ctx.fillStyle = '#1E1E1E';
  ctx.fillRect(WALL_T, 0, CANVAS_W - WALL_T * 2, CANVAS_H - WALL_T);

  // danger line
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = 'rgba(255, 80, 40, 0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(WALL_T, DANGER_Y);
  ctx.lineTo(CANVAS_W - WALL_T, DANGER_Y);
  ctx.stroke();
  ctx.restore();
}

function drawDangerGlow(intensity) {
  if (intensity < 0.01) return;
  // gentle pulse: oscillates ±15% around the base intensity
  const pulse = intensity * (0.85 + 0.15 * Math.sin(Date.now() / 180));
  const alpha  = pulse * 0.6;
  const spread = 55;

  // left inner edge
  const lgL = ctx.createLinearGradient(WALL_T, 0, WALL_T + spread, 0);
  lgL.addColorStop(0, `rgba(234,86,38,${alpha})`);
  lgL.addColorStop(1, 'rgba(234,86,38,0)');
  ctx.fillStyle = lgL;
  ctx.fillRect(WALL_T, 0, spread, CANVAS_H - WALL_T);

  // right inner edge
  const lgR = ctx.createLinearGradient(CANVAS_W - WALL_T, 0, CANVAS_W - WALL_T - spread, 0);
  lgR.addColorStop(0, `rgba(234,86,38,${alpha})`);
  lgR.addColorStop(1, 'rgba(234,86,38,0)');
  ctx.fillStyle = lgR;
  ctx.fillRect(CANVAS_W - WALL_T - spread, 0, spread, CANVAS_H - WALL_T);

  // bottom inner edge
  const lgB = ctx.createLinearGradient(0, CANVAS_H - WALL_T, 0, CANVAS_H - WALL_T - spread);
  lgB.addColorStop(0, `rgba(234,86,38,${alpha})`);
  lgB.addColorStop(1, 'rgba(234,86,38,0)');
  ctx.fillStyle = lgB;
  ctx.fillRect(WALL_T, CANVAS_H - WALL_T - spread, CANVAS_W - WALL_T * 2, spread);
}

function drawAimLine() {
  if (!canDrop || gameOver) return;
  const nut = NUT_TYPES[currentLevel];
  const clampedX = Math.max(WALL_T + nut.r + 2, Math.min(CANVAS_W - WALL_T - nut.r - 2, mouseX));

  // clip to inner play area so aim elements stay within the walls
  ctx.save();
  ctx.beginPath();
  ctx.rect(WALL_T, 0, CANVAS_W - WALL_T * 2, CANVAS_H);
  ctx.clip();

  // dashed drop line
  ctx.save();
  ctx.setLineDash([5, 7]);
  ctx.strokeStyle = 'rgba(255,220,160,0.25)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(clampedX, DROP_Y + nut.r);
  ctx.lineTo(clampedX, CANVAS_H - WALL_T);
  ctx.stroke();
  ctx.restore();

  // current nut (imgScale 1.0 for the aim preview — it's shown above the play area)
  drawNutAt(ctx, clampedX, DROP_Y, currentLevel, 0, 1.0);

  ctx.restore(); // remove clip
}

function drawNutAt(targetCtx, x, y, level, angle, imgScale = 1.25) {
  const nut = NUT_TYPES[level];
  const r   = nut.r;
  const img = CHAR_IMAGES[level];

  targetCtx.save();
  targetCtx.translate(x, y);
  targetCtx.rotate(angle);

  // drop shadow
  targetCtx.shadowColor   = 'rgba(0,0,0,0.55)';
  targetCtx.shadowBlur    = r * 0.5;
  targetCtx.shadowOffsetY = r * 0.18;

  if (img && img.complete && img.naturalWidth > 0) {
    // imgScale > 1.0 compensates for transparent padding in the PNG frame
    const s = r * imgScale;
    targetCtx.drawImage(img, -s, -s, s * 2, s * 2);
  } else {
    // fallback circle while image loads
    targetCtx.beginPath();
    targetCtx.arc(0, 0, r, 0, Math.PI * 2);
    targetCtx.fillStyle = nut.color;
    targetCtx.fill();
  }

  targetCtx.restore();
}

// ── Render next-nut preview ────────────────────────────────────────────────
function renderNextPreview() {
  const img = CHAR_IMAGES[nextLevel];
  nextCtx.clearRect(0, 0, 44, 44);
  if (img && !img.complete) {
    img.onload = () => renderNextPreview();
    return;
  }
  // fit character inside 44×44 canvas: cap drawn radius at 20px
  const r = NUT_TYPES[nextLevel].r;
  const scale = Math.min(1.25, 20 / r);
  drawNutAt(nextCtx, 22, 22, nextLevel, 0, scale);
}

// ── Main game loop ─────────────────────────────────────────────────────────
let lastTime = 0;
function loop(ts) {
  const delta = Math.min(ts - lastTime, 50);
  lastTime = ts;

  Engine.update(engine, delta);
  processMerges();
  if (!gameOver) checkGameOver();

  // update danger glow intensity (smooth lerp toward target)
  let maxDanger = 0;
  for (const id in dangerFrames) maxDanger = Math.max(maxDanger, dangerFrames[id]);
  const targetGlow = Math.min(maxDanger / 55, 1);
  dangerGlow += (targetGlow - dangerGlow) * 0.07;

  // render
  drawBackground();

  // clip to the inner play area so images don't bleed into walls or below the floor
  ctx.save();
  ctx.beginPath();
  ctx.rect(WALL_T, 0, CANVAS_W - WALL_T * 2, CANVAS_H);
  ctx.clip();

  for (const body of activeBodies) {
    if (!body.merged) {
      drawNutAt(ctx, body.position.x, body.position.y, body.nutLevel, body.angle);
    }
  }

  ctx.restore(); // remove clip before drawing the aim line

  drawDangerGlow(dangerGlow);
  drawAimLine();

  animFrameId = requestAnimationFrame(loop);
}

// ── Input ──────────────────────────────────────────────────────────────────
function getCanvasX(clientX) {
  const rect = canvas.getBoundingClientRect();
  const scaleX = CANVAS_W / rect.width;
  return (clientX - rect.left) * scaleX;
}

document.addEventListener('DOMContentLoaded', () => {
  const gameCanvas = document.getElementById('game-canvas');

  // Start screen — init() is deferred until player taps «ИГРАТЬ»
  document.getElementById('start-btn').addEventListener('click', () => {
    document.getElementById('start-overlay').classList.add('hidden');
    init();
  });

  // canvas mouse (listeners attach before init; they fire only after player starts)
  gameCanvas.addEventListener('mousemove', e => { mouseX = getCanvasX(e.clientX); });
  gameCanvas.addEventListener('click',     () => dropNut());

  // touch
  gameCanvas.addEventListener('touchstart', e => {
    e.preventDefault();
    mouseX = getCanvasX(e.touches[0].clientX);
  }, { passive: false });
  gameCanvas.addEventListener('touchmove', e => {
    e.preventDefault();
    mouseX = getCanvasX(e.touches[0].clientX);
  }, { passive: false });
  gameCanvas.addEventListener('touchend', e => {
    e.preventDefault();
    mouseX = getCanvasX(e.changedTouches[0].clientX);
    dropNut();
  }, { passive: false });

  // restart
  document.getElementById('restart-btn').addEventListener('click', () => {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    World.clear(engine.world);
    Engine.clear(engine);
    lastTime = 0;
    init();
  });

  // info modal
  document.getElementById('info-btn').addEventListener('click', () => {
    buildEvoTable();
    document.getElementById('info-overlay').classList.remove('hidden');
  });
  document.getElementById('info-close').addEventListener('click', () => {
    document.getElementById('info-overlay').classList.add('hidden');
  });
  document.getElementById('info-overlay').addEventListener('click', e => {
    if (e.target === document.getElementById('info-overlay'))
      document.getElementById('info-overlay').classList.add('hidden');
  });
});

// ── Evolution table ────────────────────────────────────────────────────────
function buildEvoTable() {
  const container = document.getElementById('evo-table');
  if (container.childElementCount > 0) return; // already built

  NUT_TYPES.forEach((nut, i) => {
    const row = document.createElement('div');
    row.className = 'evo-row';

    // Fixed 56×56 preview with Retina/HiDPI support
    const size = 56;
    const dpr  = window.devicePixelRatio || 1;
    const c = document.createElement('canvas');
    c.width  = size * dpr;
    c.height = size * dpr;
    c.style.width  = size + 'px';
    c.style.height = size + 'px';
    const cx = c.getContext('2d');
    cx.scale(dpr, dpr);
    const previewScale = (size / 2 - 3) / nut.r; // fits with 3px margin on each side
    drawNutAt(cx, size / 2, size / 2, i, 0, previewScale);

    const info = document.createElement('div');
    info.className = 'evo-info';

    const nameEl = document.createElement('div');
    nameEl.className = 'evo-name';
    nameEl.textContent = `${i + 1}. ${nut.nameRu}`;

    const subEl = document.createElement('div');
    subEl.className = 'evo-sub';
    subEl.textContent = nut.desc;

    info.append(nameEl, subEl);
    row.append(c, info);
    container.appendChild(row);
  });
}

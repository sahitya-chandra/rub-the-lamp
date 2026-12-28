const canvas = document.getElementById('fog');
const ctx = canvas.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const COLOURS = ['169,236,217', '205,180,255', '255,248,231'];
let puffs = [];
let covering = false;
let running = false;
let before = 0;

const sprites = COLOURS.map((c) => {
  const s = document.createElement('canvas');
  s.width = s.height = 128;
  const g = s.getContext('2d');
  const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  fill.addColorStop(0, `rgba(${c},.9)`);
  fill.addColorStop(.6, `rgba(${c},.45)`);
  fill.addColorStop(1, `rgba(${c},0)`);
  g.fillStyle = fill;
  g.fillRect(0, 0, 128, 128);
  return s;
});

const add = (x, y, size, speed, life) => {
  const a = -Math.PI / 2 + (Math.random() - .5) * 2.4;
  puffs.push({ x, y, size: size * (.6 + Math.random() * .8), vx: Math.cos(a) * speed * Math.random(), vy: Math.sin(a) * speed * Math.random(), life, age: 0, sprite: sprites[Math.floor(Math.random() * 3)] });
};

function frame(now) {
  // On a slow screen the smoke must still clear on time, so only long pauses are cut short.
  const dt = Math.min(.4, (now - before) / 1000);
  before = now;
  const w = innerWidth;
  const h = innerHeight;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (covering && puffs.length < 170) for (let i = 0; i < 3; i++) add(Math.random() * w, h * (.3 + Math.random() * .9), Math.max(w, h) * .3, 170, 2.6);
  ctx.clearRect(0, 0, w, h);
  puffs = puffs.filter((p) => (p.age += dt) < p.life);
  for (const p of puffs) {
    const t = p.age / p.life;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 1 - dt;
    const r = p.size * (.4 + t);
    ctx.globalAlpha = Math.min(1, t * 6) * (1 - t) * .85;
    ctx.drawImage(p.sprite, p.x - r, p.y - r, r * 2, r * 2);
  }
  running = covering || puffs.length > 0;
  if (running) requestAnimationFrame(frame);
  else ctx.clearRect(0, 0, w, h);
}

function start() {
  if (running) return;
  running = true;
  before = performance.now();
  requestAnimationFrame(frame);
}

export function puff(x, y, count) {
  if (still.matches) return;
  for (let i = 0; i < count; i++) add(x + (Math.random() - .5) * 50, y, 70, 340, 1 + Math.random());
  start();
}

export function curtain(on) {
  covering = on && !still.matches;
  if (covering) start();
}

const NS = 'http://www.w3.org/2000/svg';
const LAMP = [
  '.......#........',
  '......###.......',
  '##...#####..###.',
  '.##.########..#.',
  '..##########..#.',
  '...########.##..',
  '....######......',
  '......##........',
  '....######......',
];
const ZIGZAG = ['#...#...#...#...', '.#.#.#.#.#.#.#.#', '..#...#...#...#.'];
const GAP = '................';
const ROWS = [GAP, ...ZIGZAG, GAP, GAP, ...LAMP, GAP, GAP, ...ZIGZAG.toReversed(), GAP, GAP, '#.......#.......', GAP, GAP];
const W = 12;
const H = 10;

const mix = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')}`;
// One knitted stitch: two slanted loops that meet in a V.
const stitch = (x, y) => `M${x + 6} ${y + 12}q-6-3-5.500-10q5 1 5.500 7zM${x + 6} ${y + 12}q6-3 5.500-10q-5 1-5.500 7z`;

export function drawWall({ wall, yarn }) {
  const paths = { '#': '', '.': '' };
  ROWS.forEach((row, y) => [...row].forEach((c, x) => { paths[c] += stitch(x * W, y * H); }));
  const pattern = document.getElementById('stitches');
  pattern.setAttribute('width', 16 * W);
  pattern.setAttribute('height', ROWS.length * H);
  pattern.innerHTML = `<rect width="100%" height="100%" fill="${mix(wall, '#000000', .28)}"/><path fill="${wall}" d="${paths['.']}"/><path fill="${yarn}" d="${paths['#']}"/>`;
}

// The wish on the needles: a mystery panel that fills one stitch at a time.
const MYSTERY = [
  '...........######...........',
  '..........########..........',
  '.........###....###.........',
  '................###.........',
  '...............###..........',
  '..............###...........',
  '.............###............',
  '.............###............',
  '............................',
  '.............###............',
  '.............###............',
];
const COLS = 28;
const PANEL = ['', '', '', ...MYSTERY, '', '', ''].map((r) => r.padEnd(COLS, '.'));

export function knitPanel(svg) {
  const total = PANEL.length * COLS;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  svg.setAttribute('viewBox', `0 0 ${COLS * W} ${PANEL.length * H + 14}`);
  // A pale chart of the finished pattern shows where the wool will go.
  const chart = { '.': '', '#': '' };
  PANEL.forEach((row, y) => [...row].forEach((c, x) => { chart[c] += stitch(x * W, y * H + 12); }));
  svg.innerHTML = `<path class="chart" d="${chart['.']}"/><path class="chart mystery" d="${chart['#']}"/>` + '<path class="wool"/><path class="mystery"/><g class="needle"><path d="M-8 0H352"/><circle cx="350" cy="0" r="8"/></g>';
  const [, , wool, mystery, needle] = svg.children;
  let target = 0;
  let done = 0;
  const step = () => {
    if (!svg.isConnected) return;
    if (done < target) {
      const until = still ? target : Math.min(target, done + Math.max(1, Math.ceil((target - done) / 24)));
      const paths = { '.': '', '#': '' };
      for (; done < until; done++) {
        // Knitted from the bottom up, turning at the end of each row.
        const up = Math.floor(done / COLS);
        const y = PANEL.length - 1 - up;
        const x = up % 2 ? COLS - 1 - (done % COLS) : done % COLS;
        paths[PANEL[y][x]] += stitch(x * W, y * H + 12);
      }
      wool.setAttribute('d', (wool.getAttribute('d') ?? '') + paths['.']);
      mystery.setAttribute('d', (mystery.getAttribute('d') ?? '') + paths['#']);
      const row = Math.min(PANEL.length - 1, Math.floor(done / COLS));
      needle.setAttribute('transform', `translate(0 ${(PANEL.length - 1 - row) * H + 12}) rotate(${row % 2 ? -1 : 1} 168 0)`);
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return (share) => { target = Math.max(target, Math.round(total * Math.min(1, share))); };
}

export function garnish(el, emoji) {
  const spots = [[2, 6], [80, 13], [6, 42], [84, 50], [3, 78], [78, 86], [45, 30], [40, 93], [60, 66]];
  el.replaceChildren(...(emoji.length ? spots : []).map(([x, y], i) => {
    const span = document.createElement('span');
    span.textContent = emoji[i % emoji.length];
    span.style.cssText = `left:${x}%;top:${y}%;rotate:${(i * 47) % 50 - 25}deg`;
    return span;
  }));
}

export function drawLampDetails() {
  const fringe = document.getElementById('fringe');
  for (let i = 0; i <= 22; i++) {
    const t = i / 22;
    const x = 93 + t * 214;
    const y = 358 + Math.sin(t * Math.PI) * 11;
    const line = document.createElementNS(NS, 'path');
    line.setAttribute('d', `M${x} ${y}v${i % 2 ? 15 : 20}`);
    fringe.append(line);
  }
  const doily = document.getElementById('doily');
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', 200 + Math.cos(a) * 176);
    dot.setAttribute('cy', 482 + Math.sin(a) * 15);
    dot.setAttribute('r', 9);
    doily.append(dot);
  }
}

// A thought cloud for a box of any size: round puffs of an even width, walked around
// a pill, so it never looks stretched.
export function cloudPath(width, height) {
  const inset = 9;
  const r = (height - inset * 2) / 2;
  const flat = Math.max(0, width - inset * 2 - r * 2);
  const around = flat * 2 + Math.PI * 2 * r;
  const at = (d) => {
    if (d < flat) return [inset + r + d, inset];
    d -= flat;
    if (d < Math.PI * r) return [inset + r + flat + r * Math.sin(d / r), inset + r - r * Math.cos(d / r)];
    d -= Math.PI * r;
    if (d < flat) return [inset + r + flat - d, inset + r * 2];
    d -= flat;
    return [inset + r - r * Math.sin(d / r), inset + r + r * Math.cos(d / r)];
  };
  const puffs = Math.max(8, Math.round(around / 40));
  const points = Array.from({ length: puffs }, (_, i) => at(((i + .5) % puffs) * around / puffs));
  const [first, ...rest] = points;
  const arc = ([x, y], i) => {
    const [px, py] = points[i];
    const size = (Math.hypot(x - px, y - py) * .56).toFixed(1);
    return `A${size} ${size} 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}`;
  };
  return `M${first.map((n) => n.toFixed(1)).join(' ')}${[...rest, first].map(arc).join('')}Z`;
}

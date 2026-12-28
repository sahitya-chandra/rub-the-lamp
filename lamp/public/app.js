import { cloudPath, drawLampDetails, drawWall, garnish, knitPanel } from './art.js';
import { line } from './lines.js';
import { curtain, puff } from './smoke.js';
import { canTalk, hush, prepare, record, setVoice, talk, unlockAudio } from './voice.js';

const $ = (id) => document.getElementById(id);
const body = document.body;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT = { wall: '#a3174a', yarn: '#f4b942', accent: '#12695a' };
let state = { widgets: [], reminders: [] };
let working = false;
let shownTheme;
const STYLES = ['brass', 'candy', 'plain'];

async function api(path, options = {}) {
  const res = await fetch(`/api/${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The lamp is not answering. Check your connection and try again.');
  return data;
}
async function refresh() {
  const { purse, ...fresh } = await api('state');
  state = { ...fresh, purse: state.purse };
  showPurse(purse);
}
const post = (path, data = {}) => api(path, { method: 'POST', body: JSON.stringify(data) });

// ---------- The genie

const mood = (name) => { body.dataset.genie = name; };
const show = (text) => { $('speech').classList.remove('cloud'); $('bubble').textContent = text; };
const think = (text) => { $('speech').classList.add('cloud'); $('bubble').textContent = text; drawCloud(); };
const drawCloud = () => $('cloud').firstElementChild.setAttribute('d', cloudPath($('balloon').offsetWidth, $('balloon').offsetHeight));
const sorry = (text) => { mood('awake'); show(text); };

const still = matchMedia('(prefers-reduced-motion: reduce)');
let saying = 0;
async function say(text) {
  const mine = ++saying;
  const waiting = () => mine === saying && body.dataset.genie === 'pondering';
  mood('pondering');
  body.classList.remove('lips');
  // The words appear with the voice. Until then the genie is visibly getting ready.
  const ahem = setTimeout(() => { if (waiting()) think(line('throat')); }, 500);
  await talk(text, {
    onStart: () => { if (waiting()) { mood('talking'); show(text); } },
    onLevel: (level) => {
      if (mine !== saying || still.matches) return;
      body.classList.add('lips');
      $('mouth').style.setProperty('--open', level.toFixed(2));
    },
  });
  clearTimeout(ahem);
  if (waiting()) show(text);
  if (mine !== saying) return;
  body.classList.remove('lips');
  if (['talking', 'pondering'].includes(body.dataset.genie)) mood('awake');
}

function lampPoint() {
  const box = $('oil-lamp').getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height * .1];
}

function spoutPoint() {
  const box = $('oil-lamp').getBoundingClientRect();
  return [box.left + box.width * .04, box.top];
}

function openDock() {
  mood('awake');
  sessionStorage.setItem('awake', '1');
  $('dock').hidden = false;
  $('mute').hidden = !canTalk();
  $('lamp').setAttribute('aria-label', 'The genie is awake');
  render();
}

let hello;
function greet() {
  hello ??= line(state.widgets.length ? 'again' : 'hello');
  prepare(hello);
}

function wake() {
  if (body.dataset.genie !== 'asleep') return;
  openDock();
  navigator.vibrate?.([30, 40, 90]);
  puff(...lampPoint(), 70);
  greet();
  setTimeout(() => say(hello), 900);
}

let rubbed = 0;
let last = null;
$('lamp').addEventListener('pointermove', (e) => {
  if (body.dataset.genie !== 'asleep') return;
  if (last) {
    if (!hello) greet();
    const step = Math.min(60, Math.hypot(e.clientX - last[0], e.clientY - last[1]));
    rubbed += step;
    $('lamp').style.setProperty('--rub', Math.min(1, rubbed / 1100));
    $('lamp').style.setProperty('--wobble', Math.sin(rubbed / 28) * 2.5);
    if (Math.random() < .25) puff(...lampPoint(), 1);
    if (rubbed > 1100) wake();
  }
  last = [e.clientX, e.clientY];
});
for (const type of ['pointerleave', 'pointerup', 'pointercancel']) $('lamp').addEventListener(type, () => { last = null; });
// A click with no pointer behind it comes from a keyboard or screen reader.
$('lamp').addEventListener('click', (e) => {
  if (e.detail === 0) wake();
  else if (body.dataset.genie === 'asleep' && rubbed < 200) $('hint').textContent = 'Keep rubbing, back and forth';
});
addEventListener('pointerup', unlockAudio);
addEventListener('keydown', unlockAudio);

// ---------- Wishes

function setWorking(on) {
  working = on;
  body.classList.toggle('working', on);
  $('wish').inert = on;
  $('cooking').inert = !on;
  $('back').disabled = on;
}

const NOW = { chat: 'Choosing my words', theme: 'Dyeing the wool', reminder: 'Setting an alarm', refuse: 'Weighing it up' };

// Returns the current step, its place in the bar, and how full that part is.
function describe({ phase, draft, attempt }) {
  if (phase === 'hearing') return ['Working out what you said', 0, 40];
  if (phase === 'rewinding') return ['Winding everything back', 0, 0];
  if (phase === 'trial') return ['Testing it out of sight', 2, 60];
  if (phase === 'granting') return ['Hanging it on your wall', 3, 60];
  if (!draft?.kind) return [attempt > 1 ? 'That one was broken. Starting again' : 'Thinking it up', 0, 60];
  if (draft.kind !== 'widget') return [NOW[draft.kind], 1, 50];
  const what = `${attempt > 1 ? 'Knitting it again' : 'Knitting'}${draft.title ? ` “${draft.title}”` : ' your wish'}`;
  // The final length is unknown, so this part slows as it fills and never claims to be done.
  return [draft.lines ? `${what}, row ${draft.lines}` : what, 1, 100 * (1 - Math.exp(-draft.lines / 38))];
}

let spokenPhase;
function showProgress(job) {
  const [text, stage, fill] = describe(job);
  $('step').textContent = text;
  $('clock').textContent = job.phase === 'hearing' ? '' : `${job.seconds} ${job.seconds === 1 ? 'second' : 'seconds'}${job.seconds > 25 ? '. The fancy ones take longer.' : ''}`;
  $('cancel').hidden = !['thinking', 'trial'].includes(job.phase);
  $('bar').style.visibility = job.phase === 'rewinding' ? 'hidden' : '';
  [...$('bar').children].forEach((el, i) => {
    el.className = i === stage ? 'now' : '';
    el.style.setProperty('--fill', `${i < stage ? 100 : i === stage ? fill : 0}%`);
  });
  $('swatch').style.height = `${Math.min(150, 14 + (job.draft?.lines ?? 0) * 1.4)}px`;
  // Screen readers hear each step once, not every line.
  const phase = `${job.phase}${job.attempt}${job.draft?.kind ?? ''}`;
  if (phase !== spokenPhase) { spokenPhase = phase; $('phase').textContent = text.replace(/, row \d+$/, ''); }
  if (job.draft?.kind === 'widget') sketch(job.draft.title, stage > 1 ? 1 : fill / 100);
}

// The unfinished wish, already in its frame and still being knitted.
let knit;
function sketch(title, share) {
  let figure = $('sketch');
  if (!figure) {
    figure = document.createElement('figure');
    figure.id = 'sketch';
    figure.className = `frame draft ${STYLES[state.widgets.length % 3]}`;
    figure.innerHTML = '<div class="mount"><svg aria-hidden="true"></svg></div><figcaption></figcaption>';
    $('frames').prepend(figure);
    $('empty').hidden = true;
    knit = knitPanel(figure.querySelector('svg'));
  }
  knit(share);
  figure.querySelector('figcaption').textContent = title || 'Still on the needles';
}

function onScreen(el) {
  const box = el.getBoundingClientRect();
  const floor = innerWidth < 960 ? $('dock').getBoundingClientRect().top : innerHeight;
  return box.top >= 0 && box.top + Math.min(box.height, 160) <= floor;
}

// The page never scrolls by itself. If the new wish is out of view, offer to go there.
function announce(job) {
  const frame = job.widget && $(`frame-${job.widget}`);
  if (!frame) return;
  frame.classList.add('fresh');
  if (onScreen(frame)) return;
  const button = $('news').querySelector('button');
  $('news').querySelector('p').textContent = `“${state.widgets.at(-1).title}” is on your wall.`;
  $('news').hidden = false;
  button.onclick = () => {
    frame.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('news').hidden = true;
  };
}

const IDEAS = ['A tea timer that nags me', 'Split the pizza bill three ways', 'A coin that decides for me', 'A water tracker for today', 'Remind me to stretch in 10 minutes', 'Make everything look like the 1970s'];
const suggest = () => { $('words').placeholder = IDEAS[Math.floor(Math.random() * IDEAS.length)]; };

let followed = null;
async function follow(job) {
  followed = job.id;
  setWorking(true);
  hush();
  spokenPhase = null;
  $('news').hidden = true;
  $('wished').textContent = `“${job.text}”`;
  const rewinding = job.phase === 'rewinding';
  if (rewinding) { body.classList.add('rewinding'); curtain(true); }
  if (rewinding || body.dataset.genie !== 'thinking') think(line(rewinding ? 'rewinding' : 'working'));
  mood('thinking');
  let tried;
  let misses = 0;
  let ticks = 0;
  try {
    while (!['done', 'failed', 'cancelled'].includes(job.phase)) {
      showProgress(job);
      const soon = job.say ?? job.draft?.say;
      if (soon) prepare(soon);
      if (job.trial && job.trial !== tried) {
        tried = job.trial;
        const verdict = await rehearse(job.trial);
        await post(`trial/${job.trial}`, verdict).catch(() => {});
      }
      if (!rewinding && ++ticks % 3 === 0) puff(...spoutPoint(), 1);
      if (!rewinding && ticks % 14 === 0) think(line('working'));
      await sleep(350);
      try {
        job = await api(`job/${job.id}`);
        misses = 0;
      } catch (err) {
        if (++misses > 4) throw err;
      }
    }
    if (rewinding) await sleep(600);
    await refresh();
    $('sketch')?.remove();
    render();
    const answered = job.phase === 'done' && job.kind !== 'refuse';
    // Anything not granted goes back in the box, ready to edit.
    $('words').value = answered ? '' : job.text;
    if (rewinding) { curtain(false); body.classList.remove('rewinding'); }
    else if (answered && job.kind !== 'chat') puff(...lampPoint(), 40);
    announce(job);
    suggest();
    setWorking(false);
    if (matchMedia('(pointer: fine)').matches) $('words').focus({ preventScroll: true });
    await say(job.say);
  } catch (err) {
    sorry(err.message);
    if (!rewinding) $('words').value = job.text;
  } finally {
    // A new wish may already have started while the genie was still talking.
    if (followed === job.id) {
      followed = null;
      $('sketch')?.remove();
      curtain(false);
      body.classList.remove('rewinding');
      if (working) { setWorking(false); render(); }
    }
  }
}

$('cancel').addEventListener('click', async () => {
  if (!followed) return;
  $('cancel').disabled = true;
  await post(`cancel/${followed}`).catch((err) => show(err.message));
  $('cancel').disabled = false;
});

async function makeWish(text) {
  if (working || !text.trim()) return;
  $('wished').textContent = `“${text.trim()}”`;
  showProgress({ phase: 'thinking', attempt: 1, seconds: 0 });
  setWorking(true);
  saying++;
  hush();
  think(line('working'));
  mood('thinking');
  try {
    await follow(await post('wish', { text, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }));
  } catch (err) {
    sorry(err.message);
    setWorking(false);
  }
}

$('wish').addEventListener('submit', (e) => { e.preventDefault(); makeWish($('words').value); });
$('words').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('wish').requestSubmit(); }
});
$('back').addEventListener('click', async () => {
  if (working) return;
  setWorking(true);
  try { await follow(await post('take-back')); } catch (err) { sorry(err.message); setWorking(false); }
});

let recording = null;
$('mic').addEventListener('click', async () => {
  if (recording) return recording.stop();
  hush();
  try {
    recording = await record();
  } catch {
    return show('I cannot hear you. Allow the microphone for this page, or type your wish.');
  }
  $('mic').textContent = 'Done talking';
  $('mic').setAttribute('aria-pressed', 'true');
  show('I am listening.');
  const audio = await recording.done;
  recording = null;
  $('mic').textContent = 'Speak';
  $('mic').setAttribute('aria-pressed', 'false');
  $('wished').textContent = '“…”';
  showProgress({ phase: 'hearing' });
  setWorking(true);
  think(line('hearing'));
  mood('pondering');
  try {
    const { text } = await api('listen', { method: 'POST', headers: { 'content-type': audio.type.split(';')[0] }, body: audio });
    setWorking(false);
    if (!text) return sorry('I heard nothing. Speak up and try again.');
    $('words').value = text;
    await makeWish(text);
  } catch (err) {
    setWorking(false);
    sorry(err.message);
  }
});
$('mute').addEventListener('click', () => {
  const on = $('mute').getAttribute('aria-pressed') !== 'true';
  $('mute').setAttribute('aria-pressed', on);
  $('mute').title = on ? 'Let the genie speak' : 'Mute the genie';
  setVoice({ muted: on });
});

// ---------- Widgets live in sealed frames and talk to us only by message

function sealedFrame(src, title) {
  const frame = document.createElement('iframe');
  frame.sandbox = 'allow-scripts';
  Object.assign(frame, { src, title });
  return frame;
}

let rehearsal = null;
function rehearse(trial) {
  return new Promise((resolve) => {
    const frame = sealedFrame(`/trial/${trial}`, 'Trial');
    const timer = setTimeout(() => finish({ ok: false, error: 'It never finished loading.' }), 10_000);
    const finish = (result) => { clearTimeout(timer); rehearsal = null; frame.remove(); resolve(result); };
    rehearsal = { frame, finish };
    $('rehearsal').append(frame);
  });
}

const saves = new Map();
addEventListener('message', async (e) => {
  const msg = e.data;
  if (!msg?.lamp) return;
  const reply = (value) => e.source.postMessage({ reply: msg.id, value }, '*');
  if (rehearsal && e.source === rehearsal.frame.contentWindow) {
    if (msg.lamp === 'load' || msg.lamp === 'save') reply(null);
    if (msg.lamp === 'error') rehearsal.finish({ ok: false, error: msg.error });
    if (msg.lamp === 'ready') rehearsal.finish(msg.height > 30 ? { ok: true } : { ok: false, error: 'It rendered nothing visible.' });
    return;
  }
  const frame = [...document.querySelectorAll('.frame iframe')].find((f) => f.contentWindow === e.source);
  if (!frame) return;
  const { widget } = frame.dataset;
  if (msg.lamp === 'size') frame.style.height = `${Math.min(900, Math.max(80, Number(msg.height) || 0))}px`;
  if (msg.lamp === 'load') reply(await api(`data/${widget}`).catch(() => null));
  if (msg.lamp === 'save') {
    reply(true);
    clearTimeout(saves.get(widget));
    saves.set(widget, setTimeout(async () => {
      try {
        await post(`data/${widget}`, { value: msg.value });
        if (!working) { await refresh(); render(); }
      } catch (err) { show(err.message); }
    }, 300));
  }
});

// ---------- Drawing the page

function readableOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4));
  return .2126 * r + .7152 * g + .0722 * b > .18 ? '#3a0f2b' : '#ffffff';
}

function render() {
  const theme = { ...DEFAULT, ...state.theme };
  const key = JSON.stringify(theme);
  if (key !== shownTheme) {
    shownTheme = key;
    const root = document.documentElement.style;
    for (const name of ['wall', 'yarn', 'accent']) root.setProperty(`--${name}`, theme[name]);
    root.setProperty('--on-accent', readableOn(theme.accent));
    document.querySelector('meta[name=theme-color]').content = theme.wall;
    drawWall(theme);
    garnish($('garnish'), theme.emoji ?? []);
    $('heading').textContent = theme.heading ?? 'Granted wishes';
  }

  const keep = new Set(state.widgets.map((w) => `frame-${w.id}`));
  const rewound = body.classList.contains('rewinding');
  for (const el of [...$('frames').children]) if (!keep.has(el.id) || rewound) el.remove();
  for (const [i, w] of state.widgets.entries()) {
    if ($(`frame-${w.id}`)) continue;
    const figure = document.createElement('figure');
    figure.className = `frame ${STYLES[i % 3]}`;
    figure.id = `frame-${w.id}`;
    const mount = document.createElement('div');
    mount.className = 'mount';
    const frame = sealedFrame(`/widget/${w.id}`, w.title);
    frame.dataset.widget = w.id;
    mount.append(frame);
    const caption = document.createElement('figcaption');
    caption.textContent = w.title;
    figure.append(mount, caption);
    $('frames').prepend(figure);
  }

  $('reminders').replaceChildren(...state.reminders.filter((r) => !rung.has(r.id)).map((r) => {
    const li = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = r.at;
    time.textContent = new Date(r.at).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    li.append(time, document.createElement('br'), r.text);
    li.append(Object.assign(document.createElement('small'), { textContent: 'Keep this page open to hear it.' }));
    return li;
  }));
  $('empty').hidden = state.widgets.length + state.reminders.length > 0;
  $('last').textContent = state.lastWish?.text ?? '';
  $('last').title = state.lastWish?.text ?? '';
  $('loss').hidden = !state.lastWish?.losesSaves;
  $('regret').hidden = !state.lastWish;
}

// ---------- The credit

const cents = (n) => (n >= 1 ? `$${n.toFixed(2)}` : `${n < .0995 ? (n * 100).toFixed(1) : Math.round(n * 100)}¢`);
const hourOf = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const TYPICAL_WISH = .0125;

function showPurse(purse) {
  const spent = state.purse ? state.purse.left - purse.left : 0;
  state.purse = purse;
  for (const el of document.querySelectorAll('.left')) el.textContent = `$${purse.left.toFixed(2)}`;
  document.querySelector('.share').textContent = cents(purse.allowance);
  document.querySelector('.hours').textContent = purse.hours;
  document.querySelector('.count').textContent = Math.floor(purse.allowance / TYPICAL_WISH);
  $('mine').textContent = purse.mine > 0 ? `${cents(purse.mine)} of it for you` : `More for you at ${hourOf(purse.refills)}`;
  if (spent < .0005) return;
  $('purse').classList.remove('spent');
  void $('purse').offsetWidth; // Lets the same animation play again.
  $('purse').classList.add('spent');
}

// Everyone spends from the same lamp, so keep the number honest while someone is
// here. It stops when they wander off, because asking keeps the computer awake.
let lastSeen = Date.now();
for (const type of ['pointerdown', 'pointermove', 'keydown', 'scroll']) addEventListener(type, () => { lastSeen = Date.now(); }, { passive: true });
setInterval(() => {
  if (document.hidden || working || !state.purse || Date.now() - lastSeen > 120_000) return;
  api('purse').then(showPurse).catch(() => {});
}, 5000);

$('purse').addEventListener('click', () => $('welcome').showModal());
$('agree').addEventListener('click', () => $('welcome').close());
$('menu').addEventListener('click', () => $('scope').showModal());
$('understood').addEventListener('click', () => { $('scope').close(); $('words').focus({ preventScroll: true }); });
$('welcome').addEventListener('close', () => localStorage.setItem('welcomed', '1'));

// ---------- Reminders ring here, for as long as the page is open

const rung = new Set();
setInterval(() => {
  const due = !working && !$('welcome').open && state.reminders.find((r) => new Date(r.at) <= new Date() && !rung.has(r.id));
  if (!due) return;
  rung.add(due.id);
  post(`rang/${due.id}`).catch(() => {});
  navigator.vibrate?.([60, 60, 60]);
  if (body.dataset.genie === 'asleep') openDock();
  say(due.text);
  render();
}, 1500);

async function load() {
  await refresh();
  if (!localStorage.getItem('welcomed')) $('welcome').showModal();
  setVoice({ server: state.voice });
  $('mic').hidden = !state.voice || !navigator.mediaDevices || !window.MediaRecorder;
  render();
  // Reloading should not mean rubbing the lamp all over again.
  if (state.job || sessionStorage.getItem('awake')) { openDock(); show(line('back')); }
  if (state.job) await follow(await api(`job/${state.job}`));
}

new ResizeObserver(drawCloud).observe($('bubble'));
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--dock', innerWidth < 960 ? `${$('dock').offsetHeight}px` : '0px');
}).observe($('dock'));
drawLampDetails();
render();
load().catch((err) => show(err.message));

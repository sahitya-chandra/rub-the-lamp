import assert from 'node:assert/strict';
import { parts } from '../src/connectors.js';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalGenie } from '../src/genie-local.js';
import { Lamp } from '../src/lamp.js';
import { peek } from '../src/peek.js';
import { toUtc } from '../src/time.js';
import { checkHtml } from '../src/widget.js';

const quiet = { error() {}, warn() {} };
const widget = (title) => ({ kind: 'widget', say: 'Behold', memory: `Built ${title}`, title, html: `<p>${title}</p>` });

async function setup(answers, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'lamp-test-'));
  const asked = [];
  const lamp = new Lamp({
    genie: new LocalGenie(dir), dir, log: quiet,
    ask: async (q) => { const { signal, onProgress, ...rest } = q; asked.push(structuredClone(rest)); const a = answers.shift(); if (a instanceof Error) throw a; return typeof a === 'function' ? a(q) : a; },
    ...options,
  });
  await lamp.init();
  return { lamp, asked, dir };
}

// Plays the browser: approves or fails each trial until the job ends.
async function finish(lamp, job, verdicts = []) {
  for (let i = 0; i < 400; i++) {
    const view = lamp.jobView(job.id);
    if (view.phase === 'trial' && lamp.job.report) lamp.reportTrial(view.trial, verdicts.shift() ?? { ok: true });
    if (['done', 'failed', 'cancelled'].includes(view.phase) && !lamp.busy) return view;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('Job never finished');
}

test('taking back a wish restores the page, the data and the memory', async () => {
  const pirate = { kind: 'theme', say: 'Arr', memory: 'Turned everything pirate', theme: { wall: '#000000', yarn: '#ffffff', accent: '#aa0000', emoji: ['🏴‍☠️'], heading: 'Plunder' } };
  const { lamp, asked } = await setup([widget('Countdown'), pirate, widget('Third')]);
  const first = await finish(lamp, lamp.wish('a countdown', 'Asia/Kolkata'));
  await lamp.saveData(first.widget, { days: 5 });
  await finish(lamp, lamp.wish('pirates', 'Asia/Kolkata'));
  assert.equal((await lamp.view()).theme.heading, 'Plunder');
  await lamp.saveData(first.widget, { days: 99 });

  await finish(lamp, lamp.wish('I take it back!', 'Asia/Kolkata'));
  const view = await lamp.view();
  assert.equal(view.theme, null);
  assert.deepEqual(view.widgets.map((w) => w.title), ['Countdown']);
  assert.equal(await lamp.loadData(first.widget), '{"days":5}');
  assert.equal(view.lastWish.text, 'a countdown');

  await finish(lamp, lamp.wish('third', 'Asia/Kolkata'));
  assert.deepEqual(asked.at(-1).state.memory, ['Built Countdown']);
});

test('a wish mentioning taking things back is still a wish', async () => {
  const { lamp, asked } = await setup([widget('Returns')]);
  await finish(lamp, lamp.wish('a list of library books I need to take back', 'UTC'));
  assert.equal(asked.length, 1);
  for (const phrase of ['I take it back', 'no, wait, I take that back.', 'undo']) {
    await assert.doesNotReject(async () => { try { await finish(lamp, lamp.wish(phrase, 'UTC')); } catch (e) { if (!/no wish to take back/.test(e.message)) throw e; } });
  }
  assert.equal(asked.length, 1);
});

test('a broken widget is retried once with the error, then shown', async () => {
  const { lamp, asked } = await setup([widget('Bad'), widget('Good')]);
  const done = await finish(lamp, lamp.wish('x', 'UTC'), [{ ok: false, error: 'boom is not defined' }]);
  assert.equal(done.kind, 'widget');
  assert.equal(asked[1].failure.error, 'boom is not defined');
  assert.deepEqual((await lamp.view()).widgets.map((w) => w.title), ['Good']);
});

test('two broken attempts become a refusal and change nothing', async () => {
  const { lamp } = await setup([{ ...widget('A'), html: '<script>if (</script>' }, widget('B')]);
  const done = await finish(lamp, lamp.wish('x', 'UTC'), [{ ok: false, error: 'still broken' }]);
  assert.equal(done.kind, 'refuse');
  assert.deepEqual((await lamp.view()).widgets, []);
  assert.throws(() => lamp.takeBack(), /no wish/);
});

test('a crash or a closed page changes nothing and frees the genie', async () => {
  const { lamp } = await setup([new Error('no login'), widget('Never seen'), widget('Fine')], { trialMs: 20 });
  assert.equal((await finish(lamp, lamp.wish('x', 'UTC'))).phase, 'failed');
  const job = lamp.wish('y', 'UTC');
  assert.throws(() => lamp.wish('z', 'UTC'), /busy/);
  while (lamp.busy) await new Promise((r) => setTimeout(r, 5));
  assert.equal(lamp.jobView(job.id).phase, 'failed');
  assert.equal((await finish(lamp, lamp.wish('z', 'UTC'))).kind, 'widget');
});

test('local times convert to UTC, including across daylight saving', () => {
  assert.equal(toUtc('2027-01-01T16:00', 'Asia/Kolkata').toISOString(), '2027-01-01T10:30:00.000Z');
  assert.equal(toUtc('2027-07-01T09:00', 'America/New_York').toISOString(), '2027-07-01T13:00:00.000Z');
  assert.equal(toUtc('2027-01-01T09:00', 'America/New_York').toISOString(), '2027-01-01T14:00:00.000Z');
  assert.equal(toUtc('tomorrow', 'UTC'), null);
});

test('widget html is checked before anyone runs it', () => {
  assert.equal(checkHtml('<p>hi</p><script>(async()=>{ await lamp.load() })()</script>'), null);
  assert.match(checkHtml('<script>let = </script>'), /Script error/);
  assert.match(checkHtml('<script src="https://x.test/a.js"></script>'), /inline/);
  assert.match(checkHtml(''), /empty/);
});

test('progress can be read from a half-written answer at any point', () => {
  const full = JSON.stringify({ kind: 'widget', say: ' Tea, on time. ', title: 'Tea "timer" ☕', html: '<p>one</p>\n<b>\u00e9\\ "two"</b>\nthree' });
  for (let i = 0; i <= full.length; i++) assert.doesNotThrow(() => peek(full.slice(0, i)));
  assert.deepEqual(peek('{"kind": "wid'), { kind: undefined, say: undefined, title: undefined, lines: 0 });
  assert.equal(peek('{"kind": "chat", "say": "Half a sen').say, undefined);
  assert.deepEqual(peek(full), { kind: 'widget', say: 'Tea, on time.', title: 'Tea "timer" ☕', lines: 3 });
});

test('a wish can be cancelled while thinking or on trial, and changes nothing', async () => {
  const slow = ({ signal, onProgress }) => new Promise((_, reject) => {
    onProgress({ kind: 'widget', title: 'Half done', lines: 4 });
    signal.addEventListener('abort', () => reject(new Error('killed')));
  });
  const { lamp } = await setup([slow, widget('On trial'), widget('Kept')]);
  const first = lamp.wish('slow one', 'UTC');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(lamp.jobView(first.id).draft.title, 'Half done');
  assert.equal(lamp.jobView(first.id).text, 'slow one');
  lamp.cancel(first.id);
  assert.equal((await finish(lamp, first)).phase, 'cancelled');

  const second = lamp.wish('second', 'UTC');
  while (lamp.jobView(second.id).phase !== 'trial') await new Promise((r) => setTimeout(r, 5));
  lamp.cancel(second.id);
  while (lamp.busy) await new Promise((r) => setTimeout(r, 5));
  assert.equal(lamp.jobView(second.id).phase, 'cancelled');
  assert.deepEqual((await lamp.view()).widgets, []);

  const third = await finish(lamp, lamp.wish('third', 'UTC'));
  assert.equal(third.phase, 'done');
  assert.throws(() => lamp.cancel(third.id), /Too late/);
});

test('undo warns about lost saves only when another wish has saved something', async () => {
  const { lamp } = await setup([widget('List'), widget('Clock')]);
  const list = await finish(lamp, lamp.wish('list', 'UTC'));
  await lamp.saveData(list.widget, ['milk']);
  assert.equal((await lamp.view()).lastWish.losesSaves, false);
  const clock = await finish(lamp, lamp.wish('clock', 'UTC'));
  await lamp.saveData(clock.widget, 1);
  assert.equal((await lamp.view()).lastWish.losesSaves, false);
  await lamp.saveData(list.widget, ['milk', 'eggs']);
  assert.equal((await lamp.view()).lastWish.losesSaves, true);
});

test('the genie uses every line before repeating, and never twice running', async () => {
  // A private copy, since the other tests draw from the shared one.
  const { line } = await import('../public/lines.js?fresh');
  const said = Array.from({ length: 200 }, () => line('rewound'));
  assert.equal(new Set(said.slice(0, 10)).size, 10);
  for (let i = 1; i < said.length; i++) assert.notEqual(said[i], said[i - 1]);
});

test('saying hi is a conversation, not a wish', async () => {
  const chat = (say, memory = '') => ({ kind: 'chat', say, memory });
  const { lamp, asked, dir } = await setup([widget('Clock'), chat('Hello, you.'), chat('Noted, Sam.', 'The user is called Sam'), widget('Tea timer'), chat('Who?')]);
  await finish(lamp, lamp.wish('a clock', 'UTC'));
  const done = await finish(lamp, lamp.wish('how are you?', 'UTC'));
  assert.deepEqual([done.kind, done.say, done.widget], ['chat', 'Hello, you.', null]);
  assert.equal((await lamp.view()).widgets.length, 1);
  assert.equal((await lamp.view()).lastWish.text, 'a clock');
  const { readdir } = await import('node:fs/promises');
  assert.equal((await readdir(path.join(dir, 'checkpoints'))).length, 1);

  await finish(lamp, lamp.wish('I am Sam', 'UTC'));
  assert.deepEqual(asked.at(-1).state.recent.map((r) => r.user), ['a clock', 'how are you?']);
  await finish(lamp, lamp.wish('a tea timer', 'UTC'));
  assert.ok(asked.at(-1).state.memory.includes('The user is called Sam'));

  // Rewind past the introduction and the genie no longer knows the name.
  await finish(lamp, lamp.takeBack());
  await finish(lamp, lamp.takeBack());
  await finish(lamp, lamp.wish('who am I?', 'UTC'));
  assert.deepEqual(asked.at(-1).state.memory, []);
  assert.deepEqual(asked.at(-1).state.recent, []);
});

test('a long line is spoken in parts, and short sentences are never left alone', () => {
  const [first, second] = ['Your tea timer is ready, and so is my third sweater.', 'It rings after 3 p.m. at best, so do not wander off!'];
  assert.deepEqual(parts(`${first} ${second}`), [first, second]);
  assert.deepEqual(parts(`${first} ${second} Go on.`), [first, `${second} Go on.`]);
  assert.deepEqual(parts('Yes, yes, hello. Now, what can I knit for you?'), ['Yes, yes, hello. Now, what can I knit for you?']);
});

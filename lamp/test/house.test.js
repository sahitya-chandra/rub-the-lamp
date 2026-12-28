import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { apiBrain } from '../src/brain.js';
import { LocalGenie } from '../src/genie-local.js';
import { SpriteGenie } from '../src/genie-sprite.js';
import { House } from '../src/house.js';
import { Purse } from '../src/purse.js';
import { createApp } from '../src/server.js';

const quiet = { error() {}, warn() {} };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const widget = (title, cost = .02) => ({ kind: 'widget', say: 'Behold', memory: `Built ${title}`, title, html: `<p>${title}</p>`, cost });

async function open(t, { ask = async ({ wish }) => widget(wish), ...money } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'house-test-'));
  const time = { now: Date.parse('2026-12-28T10:00:00Z') };
  const asked = [];
  const build = () => new House({
    dir, log: quiet, genie: new LocalGenie(path.join(dir, 'rooms')),
    ask: async (q) => { asked.push(q.wish); return ask(q); },
    purse: new Purse({ file: path.join(dir, 'purse.json'), clock: () => time.now, ...money }),
  });
  const house = build();
  await house.init();
  const server = createApp({ house, secret: Buffer.alloc(32, 7) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const person = (headers = {}) => {
    let cookie = '';
    const call = async (method, url, data, more = {}) => {
      const res = await fetch(base + url, { method, headers: { cookie, ...headers, ...more }, body: data && JSON.stringify(data) });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      let parsed; try { parsed = JSON.parse(text); } catch { parsed = text; }
      return { status: res.status, body: parsed, headers: res.headers };
    };
    // Plays the whole browser: asks, passes every trial, and waits for the end.
    const wish = async (text, url = '/api/wish') => {
      const res = await call('POST', url, { text, zone: 'UTC' });
      if (res.status !== 202) return { status: res.status, ...res.body };
      for (let job = res.body; ; job = (await call('GET', `/api/job/${job.id}`)).body) {
        if (job.trial) await call('POST', `/api/trial/${job.trial}`, { ok: true });
        if (['done', 'failed', 'cancelled'].includes(job.phase)) return { status: 202, ...job };
        await pause(5);
      }
    };
    return { call, wish, hello: () => call('GET', '/api/state') };
  };
  return { house, build, person, time, asked, base, dir };
}

test('anyone can walk in, and nobody sees anyone else', async (t) => {
  const { person, base } = await open(t);
  const [ann, bob] = [person(), person()];
  assert.equal((await ann.hello()).body.widgets.length, 0);
  const made = await ann.wish('a diary');
  assert.equal(made.kind, 'widget');
  await bob.hello();
  assert.deepEqual((await bob.hello()).body.widgets, []);
  for (const url of [`/widget/${made.widget}`, `/api/data/${made.widget}`, `/api/job/${made.id}`]) assert.equal((await bob.call('GET', url)).status, 404, url);
  assert.equal((await bob.call('POST', '/api/take-back')).status, 400, 'there is nothing of theirs to take back');

  const page = await ann.call('GET', `/widget/${made.widget}`);
  assert.match(page.headers.get('content-security-policy'), /^sandbox allow-scripts; default-src 'none'/);
  for (const origin of ['https://evil.test', 'null']) assert.equal((await ann.call('POST', '/api/take-back', {}, { origin })).status, 403);
  assert.equal((await fetch(`${base}/api/wish`, { method: 'POST', body: '{"text":"x"}' })).status, 401);
  assert.equal((await fetch(`${base}/api/data/${made.widget}`, { headers: { cookie: 'visitor=abc.beef' } })).status, 401);
  for (const url of ['/..%2fsrc%2fserver.js', '/%2e%2e/src/server.js', '/index.html%00.css']) assert.ok((await fetch(base + url)).status >= 400, url);
  assert.equal((await fetch(base)).status, 200);

  await ann.wish('', '/api/take-back');
  assert.deepEqual((await ann.hello()).body.widgets, []);
});

test('everyone gets a share that refills, and the lamp never spends what it does not have', async (t) => {
  const thrifty = [];
  const { person, time, build } = await open(t, { total: .5, allowance: .1, hours: 3, ask: async (q) => { thrifty.push(q.thrifty); return widget(q.wish, .05); } });
  const ann = person();
  await ann.hello();
  assert.deepEqual([(await ann.wish('one')).status, (await ann.wish('two')).status], [202, 202]);
  let { purse } = (await ann.hello()).body;
  assert.deepEqual([purse.left, purse.mine, purse.refills].map((n) => Number(n.toFixed?.(4) ?? n)), [.4, 0, time.now + 3 * 3_600_000]);
  const refused = await ann.wish('three');
  assert.equal(refused.status, 429);
  assert.match(refused.error, /about 3 hours/);
  assert.equal((await ann.wish('thanks')).status, 202, 'manners are free');
  assert.equal((await ann.wish('I take it back')).kind, 'rewind', 'and so is regret');

  time.now += 3 * 3_600_000;
  assert.equal((await ann.hello()).body.purse.mine, .1);
  assert.equal((await ann.wish('four')).status, 202);

  // The count survives a restart, and ends for everybody at the same time.
  assert.deepEqual(thrifty, [true, true, true], 'under a dollar, so it economises');
  const again = build();
  await again.init();
  assert.equal(again.purse.view('x').left.toFixed(2), '0.35');
  for (let i = 0; i < 4; i++) { const p = person(); await p.hello(); await p.wish(`a ${i}`); await p.wish(`b ${i}`); }
  const late = person();
  assert.equal((await late.hello()).body.purse.left.toFixed(2), '0.00');
  assert.match((await late.wish('me too')).error, /lamp is broke/);
});

test('clearing cookies does not earn endless shares', async (t) => {
  const { person } = await open(t, { allowance: .05, ask: async ({ wish }) => widget(wish, .05) });
  const results = [];
  for (let i = 0; i < 6; i++) { const p = person({ 'fly-client-ip': '203.0.113.9' }); await p.hello(); results.push((await p.wish(`thing ${i}`)).status); }
  assert.deepEqual(results, [202, 202, 202, 202, 429, 429]);
  const other = person({ 'fly-client-ip': '203.0.113.10' });
  await other.hello();
  assert.equal((await other.wish('hello clock')).status, 202);
});

test('nothing is paid for twice, or for good manners', async (t) => {
  const { person, asked } = await open(t);
  const [ann, bob] = [person(), person()];
  await ann.hello();
  await bob.hello();
  for (const said of ['hi', 'Hello genie!', 'thank you so much']) assert.equal((await ann.wish(said)).kind, 'chat');
  assert.deepEqual(asked, []);
  await ann.wish('A tea timer');
  await bob.wish('a tea timer!');
  assert.deepEqual(asked, ['A tea timer']);
  assert.equal((await bob.hello()).body.purse.mine, .2);
  await bob.wish('a tea timer');
  assert.equal(asked.length, 2, 'once there is history, the answer is made fresh');
});

test('a failed or cancelled wish is still counted', async (t) => {
  const { person } = await open(t, { ask: async () => { throw Object.assign(new Error('boom'), { cost: .013 }); } });
  const ann = person();
  await ann.hello();
  assert.equal((await ann.wish('a clock')).phase, 'failed');
  assert.equal((await ann.hello()).body.purse.mine.toFixed(3), '0.187');
});

test('a reminder rings once, even if the genie is rewound past it', async (t) => {
  const { person } = await open(t, { ask: async ({ wish }) => (wish === 'later' ? widget('Later') : { kind: 'reminder', say: 'ok', memory: 'm', remindAt: '2099-01-01T16:00', remindText: 'Aunt inbound' }) });
  const ann = person();
  await ann.hello();
  await ann.wish('warn me');
  await ann.wish('later');
  const [reminder] = (await ann.hello()).body.reminders;
  assert.equal(reminder.text, 'Aunt inbound');
  await ann.call('POST', `/api/rang/${reminder.id}`, {});
  await ann.wish('', '/api/take-back');
  assert.deepEqual((await ann.hello()).body.reminders, []);
});

// A pretend Sprite: one disk, whole-disk saves, and a slow rewind.
function pretendSprite({ rewindMs = 1200 } = {}) {
  let disk = {};
  const saves = {};
  const log = [];
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  const http = async (url, { body }) => {
    const { pathname, searchParams } = new URL(url);
    const what = pathname.split('/').at(-1);
    if (what === 'checkpoint') { log.push('save'); saves[JSON.parse(body).id] = { ...disk }; return json({ type: 'ok' }); }
    if (what === 'write') { log.push('write'); disk[searchParams.get('path')] = body; return json({ type: 'ok' }); }
    const { command, env } = JSON.parse(body);
    const done = (exit_status, stdout = '') => json({ type: 'exec', exit_status, stdout });
    const rooms = (keep) => Object.fromEntries(Object.entries(disk).filter(([f]) => f.startsWith(env.HOME_DIR) && keep(f.slice(env.HOME_DIR.length + 1).split('/')[0])));
    if (command.startsWith('if [ -e')) { log.push('read'); const now = disk[env.FILE]; await pause(20); return now === undefined ? done(44) : done(0, now); }
    if (command.includes('tar -czf')) { const others = rooms((r) => r !== env.ROOM); disk[env.CARRIED] = Object.keys(others).length ? gzipSync(JSON.stringify(others)) : Buffer.alloc(0); return done(0, `${disk[env.CARRIED].length}\n`); }
    if (command.startsWith('tail -c')) { log.push('piece'); return done(0, disk[env.CARRIED].subarray(env.FROM - 1, env.FROM - 1 + Number(env.PIECE)).toString('base64').slice(0, 1_048_576)); }
    if (command.startsWith('touch')) { log.push('rewind'); disk.marker = '1'; const id = /restore (\S+)/.exec(command)[1]; setTimeout(() => { disk = { ...saves[id] }; }, rewindMs); return done(0); }
    if (command.startsWith('[ !')) return done(disk.marker ? 1 : 0);
    if (command.startsWith('sudo')) { log.push('put back'); const kept = JSON.parse(gunzipSync(disk[env.CARRIED])); disk = { ...rooms((r) => r === env.ROOM), ...kept }; return done(0); }
    throw new Error(command);
  };
  return { http, log, files: () => disk };
}

test('one person rewinding never costs another person anything', async () => {
  const sprite = pretendSprite();
  const genie = new SpriteGenie({ sprite: 'genie', token: 't', fetch: sprite.http });
  const [ann, bob, cat] = ['ann', 'bob', 'cat'].map((id) => genie.room(id));
  await ann.write('state.json', 'ann 1');
  await bob.write('state.json', 'bob 1');
  const big = randomBytes(1_000_000).toString('hex'); // Too much for Fly to hand over in one go.
  await cat.write('widgets/big.html', big);
  await cat.write('state.json', 'cat 1');
  const bobs = await bob.checkpoint('b');
  await bob.write('state.json', 'bob 2');
  const anns = await ann.checkpoint('a');
  await ann.write('state.json', 'ann 2');
  await ann.write('widgets/x.html', 'secret');
  await cat.write('state.json', 'cat 2');

  // Bob goes back first, to a time before Ann's save. Ann then goes back to a time
  // when Bob still had "bob 2", which must not bring it back to him.
  await bob.restore(bobs);
  await ann.restore(anns);
  const fresh = new SpriteGenie({ sprite: 'genie', token: 't', fetch: sprite.http });
  const now = async (id, file = 'state.json') => fresh.room(id).read(file);
  assert.deepEqual([await now('ann'), await now('bob'), await now('cat'), await now('ann', 'widgets/x.html')], ['ann 1', 'bob 1', 'cat 2', null]);
  assert.equal(await now('cat', 'widgets/big.html'), big);
  assert.ok(sprite.log.filter((l) => l === 'piece').length >= 4);
  assert.equal(await ann.read('state.json'), 'ann 1');
  assert.throws(() => genie.room('../etc'), /Bad room/);
  await assert.rejects(ann.read('../../etc/passwd'), /Bad genie file/);
  await assert.rejects(ann.restore("x'; rm -rf ~"), /Bad checkpoint/);
});

test('reads and writes made during a rewind wait for it, except what is already known', async () => {
  const sprite = pretendSprite();
  const genie = new SpriteGenie({ sprite: 'genie', token: 't', fetch: sprite.http });
  const [ann, bob] = [genie.room('ann'), genie.room('bob')];
  await ann.write('state.json', 'before');
  await bob.write('state.json', 'bob');
  const save = await ann.checkpoint('a');
  await ann.write('state.json', 'after');
  const began = Date.now();
  const rewind = ann.restore(save);
  assert.equal(await bob.read('state.json'), 'bob');
  assert.ok(Date.now() - began < 300, 'Bob did not have to wait');
  const [read] = await Promise.all([ann.read('state.json'), bob.write('state.json', 'bob, busy'), rewind]);
  assert.equal(read, 'before');
  const fresh = new SpriteGenie({ sprite: 'genie', token: 't', fetch: sprite.http });
  assert.equal(await fresh.room('bob').read('state.json'), 'bob, busy');
});

test('the price is worked out from what Claude says it used', async () => {
  const events = (stop, text = '{"kind":"chat","say":"Hi","memory":""}') => [
    { type: 'message_start', message: { usage: { input_tokens: 100, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0, output_tokens: 1 } } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text } },
    ...(stop ? [{ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 1000 } }] : []),
  ];
  const brain = (list, boom) => apiBrain({ messages: { stream: () => (async function* () { yield* list; if (boom) throw boom; }()) } });
  const seen = [];
  const answer = await brain(events('end_turn'))('x', { onProgress: (d) => seen.push(d.kind) });
  assert.equal(answer.say, 'Hi');
  assert.equal(answer.cost.toFixed(6), '0.010500');
  assert.deepEqual(seen, ['chat']);
  assert.equal((await brain(events('refusal'))('x', {})).kind, 'refuse');
  const tooBig = await brain(events('max_tokens', '{"kind":"widget","say":"Behold'))('x', {});
  assert.deepEqual([tooBig.kind, tooBig.html, tooBig.cost.toFixed(4)], ['refuse', undefined, '0.0105']);
  await assert.rejects(brain(events(null, 'x'.repeat(3000)), new Error('cancelled'))('x', {}), (err) => err.cost.toFixed(4) === '0.0105');
  await assert.rejects(brain([], new Error('offline'))('x', {}), (err) => err.cost === 0);
});

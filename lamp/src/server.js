import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askClaude } from './brain.js';
import { hasVoice, listen, speak } from './connectors.js';
import { LocalGenie } from './genie-local.js';
import { SpriteGenie } from './genie-sprite.js';
import { UserError } from './errors.js';
import { House } from './house.js';
import { costsNothing } from './lamp.js';
import { Purse } from './purse.js';
import { WIDGET_CSP, widgetPage } from './widget.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const PAGE_CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const DAY = 86_400;

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new UserError('That was too big.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function json(req, limit = 120_000) {
  try {
    return JSON.parse((await body(req, limit)).toString() || '{}');
  } catch (err) {
    throw err instanceof UserError ? err : new UserError('That request was not valid JSON.');
  }
}

const digest = (s) => createHash('sha256').update(String(s)).digest();

export function createApp({ house, secret }) {
  // Nobody signs in. A visitor is a random number in a signed cookie.
  const sign = (id) => createHmac('sha256', secret).update(`visitor:${id}`).digest('hex');
  const visitorOf = (req) => {
    const [id, mac] = (/(?:^|;\s*)visitor=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '').split('.');
    return mac && timingSafeEqual(digest(mac), digest(sign(id))) ? id : null;
  };
  // Kept only as a scrambled number in memory, to stop one person collecting shares.
  const addressOf = (req) => {
    const ip = req.headers['fly-client-ip']; // Set by Fly, so it cannot be made up.
    return ip && createHmac('sha256', secret).update(`address:${ip}`).digest('hex').slice(0, 16);
  };

  async function route(req, res, url) {
    const send = (status, data, headers = {}) => {
      const raw = Buffer.isBuffer(data) || typeof data === 'string';
      res.writeHead(status, {
        'content-type': 'application/json', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers,
      });
      res.end(raw ? data : JSON.stringify(data));
    };
    const at = `${req.method} ${url.pathname}`;
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';

    if (req.method === 'POST') {
      // Sealed widget frames have the origin "null", so they fail this too.
      const origin = req.headers.origin;
      if (origin && URL.parse(origin)?.host !== req.headers.host) throw new UserError('Wrong origin.', 403);
    }
    if (req.method === 'GET' && !/^\/(api|widget|trial)\//.test(url.pathname)) {
      const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
      if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) throw new UserError('Not found.', 404);
      const data = await readFile(file).catch(() => { throw new UserError('Not found.', 404); });
      const cache = file.endsWith('.woff2') ? 'public, max-age=31536000, immutable' : 'no-cache';
      return send(200, data, { 'content-type': TYPES[path.extname(file)], 'content-security-policy': PAGE_CSP, 'cache-control': cache });
    }

    const known = visitorOf(req);
    const visitor = known ?? randomBytes(12).toString('hex');
    if (!known) {
      if (at !== 'GET /api/state') throw new UserError('Your browser did not say who you are. Allow cookies for this page and reload it.', 401);
      res.setHeader('set-cookie', `visitor=${visitor}.${sign(visitor)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * DAY}${secure}`);
    }
    const { purse } = house;
    // Someone new has nothing to look up, so the genie's computer can sleep on.
    if (!known) return send(200, { widgets: [], theme: null, reminders: [], lastWish: null, job: null, voice: hasVoice, purse: purse.view(visitor) });
    const lamp = await house.lamp(visitor);

    let m;
    if (at === 'GET /api/state') return send(200, { ...(await lamp.view()), voice: hasVoice, purse: purse.view(visitor) });
    if (at === 'GET /api/purse') return send(200, purse.view(visitor));
    if (at === 'POST /api/wish') {
      const { text, zone } = await json(req, 5_000);
      if (!costsNothing(text)) {
        purse.check(visitor, addressOf(req));
        house.checkRoom();
      }
      const job = lamp.wish(text, zone);
      return send(202, lamp.jobView(job.id));
    }
    if (at === 'POST /api/take-back') {
      const job = lamp.takeBack();
      return send(202, lamp.jobView(job.id));
    }
    if ((m = /^GET \/api\/job\/([a-f0-9]+)$/.exec(at))) return send(200, lamp.jobView(m[1]));
    if ((m = /^POST \/api\/cancel\/([a-f0-9]+)$/.exec(at))) {
      lamp.cancel(m[1]);
      return send(200, { ok: true });
    }
    if ((m = /^POST \/api\/trial\/([a-f0-9]+)$/.exec(at))) {
      const { ok, error } = await json(req, 5_000);
      lamp.reportTrial(m[1], { ok: ok === true, error });
      return send(200, { ok: true });
    }
    if ((m = /^POST \/api\/rang\/([a-f0-9]+)$/.exec(at))) {
      await lamp.rang(m[1]);
      return send(200, { ok: true });
    }
    if ((m = /^GET \/(trial|widget)\/([a-f0-9]+)$/.exec(at))) {
      const html = m[1] === 'trial' ? lamp.trialPage(m[2]) : await lamp.widgetHtml(m[2]);
      if (html === null) throw new UserError('Not found.', 404);
      return send(200, widgetPage(html), { 'content-type': TYPES['.html'], 'content-security-policy': WIDGET_CSP });
    }
    if ((m = /^GET \/api\/data\/([a-f0-9]+)$/.exec(at))) return send(200, await lamp.loadData(m[1]));
    if ((m = /^POST \/api\/data\/([a-f0-9]+)$/.exec(at))) {
      await lamp.saveData(m[1], (await json(req)).value);
      return send(200, { ok: true });
    }
    if (at === 'POST /api/speak' && hasVoice) {
      const text = String((await json(req, 5_000)).text ?? '').slice(0, 300);
      if (!text) throw new UserError('Nothing to say.');
      await purse.clip(visitor);
      return send(200, await speak(text), { 'content-type': 'audio/mpeg' });
    }
    if (at === 'POST /api/listen' && hasVoice) {
      const type = req.headers['content-type'] ?? '';
      if (!type.startsWith('audio/')) throw new UserError('Expected audio.', 415);
      await purse.clip(visitor);
      return send(200, { text: await listen(await body(req, 5_000_000), type) });
    }
    throw new UserError('Not found.', 404);
  }

  return createServer((req, res) => {
    route(req, res, new URL(req.url, 'http://lamp')).catch((err) => {
      if (!(err instanceof UserError)) console.error(err);
      if (res.headersSent) return res.destroy();
      res.writeHead(err.status ?? 500, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ error: err instanceof UserError ? err.message : 'The lamp flickered. Try that again.' }));
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.env.LAMP_DATA || '.data');
  const host = process.env.LAMP_HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8080);
  await mkdir(dir, { recursive: true });
  const secretFile = path.join(dir, 'secret');
  const secret = await readFile(secretFile).catch(async () => {
    const fresh = randomBytes(32);
    await writeFile(secretFile, fresh, { mode: 0o600 });
    return fresh;
  });
  const sprite = process.env.LAMP_GENIE_SPRITE;
  const house = new House({
    dir, ask: askClaude,
    genie: sprite ? new SpriteGenie({ sprite, token: process.env.LAMP_GENIE_TOKEN }) : new LocalGenie(path.join(dir, 'rooms')),
    purse: new Purse({
      file: path.join(dir, 'purse.json'),
      total: Number(process.env.LAMP_CREDIT_USD || 5), allowance: Number(process.env.LAMP_SHARE_USD || .2), hours: Number(process.env.LAMP_SHARE_HOURS || 3),
    }),
  });
  await house.init();
  createApp({ house, secret }).listen(port, host, () => console.log(`The lamp is on at http://${host}:${port}`));
}

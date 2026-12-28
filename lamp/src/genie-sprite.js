// The genie's computer: a separate Sprite that the Lamp can read, write, save and
// rewind through Fly's API. The token it uses works on that one Sprite only.
//
// Everyone has a room on it. A rewind takes the whole computer back, so everybody
// else's rooms are carried out first and put back afterwards.
import { gunzipSync } from 'node:zlib';

const API = 'https://api.sprites.dev/v1';
const HOME = '/home/sprite/rooms';
const CARRIED = '/home/sprite/.carried.tgz';
const PIECE = 600_000;
const MARKER = '/home/sprite/.rewinding';
const ROOM = /^[a-z0-9]+$/;
const SAFE = /^[a-z0-9]+\/[a-z0-9-]+(\/[a-z0-9-]+)?\.(json|html)$/;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export class SpriteGenie {
  // What the genie holds is remembered here, room by room, so looking at the page
  // does not keep a second computer awake. A rewind throws that room's copy away.
  #rooms = new Map();
  #rewinding = null;
  #rewindingRoom = null;
  #working = new Set();

  constructor({ sprite, token, fetch: http = fetch }) {
    this.base = `${API}/sprites/${sprite}`;
    this.token = token;
    this.http = http;
  }

  async #call(method, path, body, { type = 'application/json', timeout = 60_000 } = {}) {
    for (let attempt = 1; ; attempt++) {
      const res = await this.http(this.base + path, {
        method, body, signal: AbortSignal.timeout(timeout),
        headers: { authorization: `Bearer ${this.token}`, 'sprites-api-version': '2026-12-01', 'content-type': type },
      });
      const text = await res.text();
      const events = text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      const failed = events.find((e) => e.type === 'error' || (e.error && !e.type));
      if (res.ok && !failed) return events;
      // Refused before anything happened, so these are safe to repeat.
      if ([429, 503].includes(res.status) && attempt < 4) { await pause(700 * attempt); continue; }
      throw new Error(`Genie Sprite: ${method} ${path.split('?')[0]} answered ${res.status}: ${JSON.stringify(failed ?? text).slice(0, 300)}`);
    }
  }

  async #exec(command, env = {}, timeout = 30_000) {
    const events = await this.#call('POST', '/exec', JSON.stringify({ command, env, stream: false, timeout_ms: 20_000 }), { timeout });
    const result = events.find((e) => e.type === 'exec');
    if (!result) throw new Error(`Genie Sprite: no result from a command: ${JSON.stringify(events).slice(0, 300)}`);
    return result;
  }

  #path(name) {
    if (!SAFE.test(name)) throw new Error(`Bad genie file name: ${name}`);
    return `${HOME}/${name}`;
  }

  room(id) {
    if (!ROOM.test(id)) throw new Error(`Bad room: ${id}`);
    return {
      read: (name) => this.read(`${id}/${name}`),
      write: (name, text) => this.write(`${id}/${name}`, text),
      checkpoint: (comment) => this.checkpoint(comment),
      restore: (save) => this.restore(save, id),
    };
  }

  #seen(name) {
    const id = name.split('/')[0];
    if (!this.#rooms.has(id)) this.#rooms.set(id, new Map());
    return this.#rooms.get(id);
  }

  // Nothing may start during a rewind, and a rewind waits for what has started.
  async #during(work) {
    while (this.#rewinding) await this.#rewinding;
    const running = work();
    this.#working.add(running);
    try { return await running; } finally { this.#working.delete(running); }
  }

  async read(name) {
    const file = this.#path(name);
    if (this.#seen(name).has(name) && this.#rewindingRoom !== name.split('/')[0]) return this.#seen(name).get(name);
    return this.#during(async () => {
      const seen = this.#seen(name);
      if (seen.has(name)) return seen.get(name);
      const result = await this.#exec('if [ -e "$FILE" ]; then cat "$FILE"; else exit 44; fi', { FILE: file });
      if (![0, 44].includes(result.exit_status)) throw new Error(`Genie Sprite: could not read ${name}: ${JSON.stringify(result).slice(0, 300)}`);
      const text = result.exit_status === 44 ? null : result.stdout;
      seen.set(name, text);
      return text;
    });
  }

  async write(name, text) {
    const query = new URLSearchParams({ path: this.#path(name), mkdirParents: 'true' });
    return this.#during(async () => {
      const seen = this.#seen(name);
      seen.delete(name);
      await this.#call('PUT', `/fs/write?${query}`, text, { type: 'application/octet-stream' });
      seen.set(name, text);
    });
  }

  async checkpoint(comment) {
    return this.#during(async () => {
      const id = `wish-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      await this.#call('POST', '/checkpoint', JSON.stringify({ id, comment: Buffer.from(comment).subarray(0, 400).toString() }));
      return id;
    });
  }

  async restore(id, room) {
    if (!/^wish-[a-z0-9]+$/.test(id)) throw new Error(`Bad checkpoint: ${id}`);
    while (this.#rewinding) await this.#rewinding;
    const work = Promise.allSettled([...this.#working]).then(() => this.#restore(id, room));
    this.#rewindingRoom = room;
    this.#rewinding = work.catch(() => {});
    try { await work; } finally { this.#rewinding = null; this.#rewindingRoom = null; }
  }

  // Everyone's things except this room's, as one archive. Fly returns at most about a
  // megabyte from a command, so a big archive is fetched in pieces. The one left by the
  // last rewind belongs to root, so it is removed rather than overwritten.
  async #carryOut(room) {
    const packed = await this.#exec('cd "$HOME_DIR" && if [ -n "$(find . -mindepth 1 -maxdepth 1 ! -name "$ROOM")" ]; then rm -f "$CARRIED" && tar -czf "$CARRIED" --exclude="./$ROOM" . && stat -c %s "$CARRIED"; else echo 0; fi', { HOME_DIR: HOME, ROOM: room, CARRIED });
    if (packed.exit_status !== 0) throw new Error(`Genie Sprite: could not pack the other rooms: ${JSON.stringify(packed).slice(0, 300)}`);
    const pieces = [];
    for (let from = 0; from < Number(packed.stdout); from += PIECE) {
      const piece = await this.#exec('tail -c "+$FROM" "$CARRIED" | head -c "$PIECE" | base64 -w0', { FROM: String(from + 1), PIECE: String(PIECE), CARRIED });
      pieces.push(Buffer.from(piece.stdout, 'base64'));
    }
    return Buffer.concat(pieces);
  }

  async #restore(id, room) {
    const carried = await this.#carryOut(room);
    if (carried.length) gunzipSync(carried); // Throws if any of it is missing, while nothing has been lost yet.
    this.#rooms.delete(room);
    // Fly refuses a restore through its API from a token limited to one Sprite, so
    // the genie rewinds itself. It must wait until this command has ended to do so.
    // The marker is written after the checkpoint, so it vanishes only if the disk
    // really has gone back.
    await this.#exec(`touch ${MARKER} && sync && setsid -f sh -c '
      for i in 1 2 3 4 5 6 7 8; do sleep .3; sprite-env checkpoint restore ${id} && exit; done' </dev/null >/dev/null 2>&1`);
    const deadline = Date.now() + 45_000;
    await pause(2500);
    for (;;) {
      try {
        if ((await this.#exec(`[ ! -e ${MARKER} ]`, {}, 3000)).exit_status === 0) break;
      } catch { /* still restarting */ }
      if (Date.now() > deadline) throw new Error(`Genie Sprite: ${id} was not restored in time`);
      await pause(400);
    }
    if (!carried.length) return;
    await this.#call('PUT', `/fs/write?${new URLSearchParams({ path: CARRIED })}`, carried, { type: 'application/octet-stream' });
    const back = await this.#exec('sudo sh -c \'mkdir -p "$0" && cd "$0" && find . -mindepth 1 -maxdepth 1 ! -name "$1" -exec rm -rf {} + && tar -xzf "$2"\' "$HOME_DIR" "$ROOM" "$CARRIED"', { HOME_DIR: HOME, ROOM: room, CARRIED });
    if (back.exit_status !== 0) throw new Error(`Genie Sprite: could not put the other rooms back: ${JSON.stringify(back).slice(0, 300)}`);
  }
}

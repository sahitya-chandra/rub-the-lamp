// Every cent the genie spends. Anthropic does not tell an app how much credit is
// left, so the lamp starts from what was bought and counts down using the exact
// usage that comes back with each reply.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { UserError } from './errors.js';

const HOUR = 3_600_000;
const LAST_COINS = .03; // Not enough to be sure of finishing one more wish.
const SHARED = 4; // People behind one address (an office, say) get this many shares between them.

export class Purse {
  #addresses = {};
  #from = new Map();

  constructor({ file, total = 5, allowance = .2, hours = 3, clips = 60, clock = Date.now }) {
    Object.assign(this, { file, total, allowance, hours, clips, clock });
  }

  async init() {
    const saved = await readFile(this.file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return '{}'; throw err; });
    this.book = { spent: 0, people: {}, ...JSON.parse(saved) };
  }

  async #save() {
    for (const [id, p] of Object.entries(this.book.people)) if (this.#over(p)) delete this.book.people[id];
    // One write at a time, or two people finishing together could garble the file.
    this.saving = (this.saving ?? Promise.resolve()).catch(() => {}).then(async () => {
      await writeFile(`${this.file}.tmp`, JSON.stringify(this.book, null, 2));
      await rename(`${this.file}.tmp`, this.file);
    });
    return this.saving;
  }

  #over(share) { return this.clock() - share.since >= this.hours * HOUR; }

  // A share starts with someone's first wish and fills up again when its hours are over.
  #share(shares, key) {
    const found = shares[key];
    return found && !this.#over(found) ? found : { since: this.clock(), used: 0, clips: 0 };
  }

  #person(id) { return this.#share(this.book.people, id); }
  #address(ip) { return this.#share(this.#addresses, ip); }

  get left() { return Math.max(0, this.total - this.book.spent); }

  view(id) {
    const me = this.#person(id);
    return {
      left: this.left, total: this.total, allowance: this.allowance, hours: this.hours,
      mine: Math.max(0, this.allowance - me.used), refills: me.used ? me.since + this.hours * HOUR : null,
    };
  }

  check(id, ip) {
    if (ip) this.#from.set(id, ip);
    if (this.left < LAST_COINS) throw new UserError('The lamp is broke. Not as a figure of speech. The demo video is still free.', 429);
    const me = this.#person(id);
    const us = ip && this.#address(ip);
    const gone = me.used >= this.allowance ? me : us?.used >= this.allowance * SHARED ? us : null;
    if (gone) throw new UserError(`That was your share, and my owner is not made of money. It fills up again in ${this.#wait(gone)}.`, 429);
  }

  #wait(share) {
    const minutes = Math.ceil((share.since + this.hours * HOUR - this.clock()) / 60_000);
    return minutes > 90 ? `about ${Math.round(minutes / 60)} hours` : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }

  async charge(id, cost) {
    const me = this.#person(id);
    me.used += cost;
    this.book.people[id] = me;
    const ip = this.#from.get(id);
    if (ip) {
      const us = this.#address(ip);
      us.used += cost;
      this.#addresses[ip] = us;
    }
    this.book.spent += cost;
    await this.#save();
  }

  // The voice is paid for separately, so it has a simple limit of its own.
  async clip(id) {
    const me = this.#person(id);
    if (me.clips >= this.clips) throw new UserError('The genie has lost its voice for now. Type instead.', 429);
    me.clips += 1;
    this.book.people[id] = me;
    await this.#save();
  }
}

// Everyone who opens the page gets a lamp of their own: their own wishes, memory and
// share of the credit. They all live on the genie's one computer, in separate rooms.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.js';
import { Lamp } from './lamp.js';

const HANDS = 6; // Wishes the genie will work on at once.
const COST_UNKNOWN = .02;
const RUNNING_LOW = 1; // Dollars left when the genie starts to economise.
const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export class House {
  #lamps = new Map();
  #open = new Set();
  #recipes = new Map();

  constructor({ genie, dir, ask, purse, ...rest }) {
    Object.assign(this, { genie, dir, ask, purse, rest });
    this.recipeFile = path.join(dir, 'recipes.json');
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
    await this.purse.init();
    const saved = await readFile(this.recipeFile, 'utf8').catch((err) => { if (err.code === 'ENOENT') return '[]'; throw err; });
    this.#recipes = new Map(JSON.parse(saved));
  }

  lamp(id) {
    if (!this.#lamps.has(id)) {
      const lamp = new Lamp({ genie: this.genie.room(id), dir: path.join(this.dir, 'people', id), ask: (question) => this.#answer(id, question), ...this.rest });
      const ready = lamp.init().then(() => lamp);
      ready.catch(() => this.#lamps.delete(id));
      this.#lamps.set(id, ready);
      this.#open.add(lamp);
    }
    return this.#lamps.get(id);
  }

  checkRoom() {
    if ([...this.#open].filter((l) => l.busy).length >= HANDS) throw new UserError('The genie has its hands full with other people. Try again in a few seconds.', 409);
  }

  // The same wish from someone the genie knows nothing about gets the same answer, so
  // it is only paid for once. Anything that builds on earlier wishes is always fresh.
  async #answer(id, question) {
    const { state, wish, failure } = question;
    const blank = !state.memory.length && !state.recent.length && !state.widgets.length && !state.theme;
    const key = blank ? plain(wish) : '';
    if (key && failure) this.#recipes.delete(key);
    if (key && !failure && this.#recipes.has(key)) return structuredClone(this.#recipes.get(key));
    this.purse.check(id);
    try {
      const { cost, ...answer } = await this.ask({ ...question, thrifty: this.purse.left < RUNNING_LOW });
      await this.purse.charge(id, cost ?? COST_UNKNOWN);
      if (key && answer.kind === 'widget') await this.#keep(key, answer);
      return answer;
    } catch (err) {
      await this.purse.charge(id, err.cost ?? COST_UNKNOWN);
      throw err;
    }
  }

  async #keep(key, answer) {
    this.#recipes.set(key, answer);
    if (this.#recipes.size > 200) this.#recipes.delete(this.#recipes.keys().next().value);
    await writeFile(`${this.recipeFile}.tmp`, JSON.stringify([...this.#recipes]));
    await rename(`${this.recipeFile}.tmp`, this.recipeFile);
  }
}

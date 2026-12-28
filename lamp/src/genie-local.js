// The genie's computer, faked with a folder. On Fly this is a second Sprite and
// checkpoint/restore are the platform's own; here they are directory copies.
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const SAFE = /^[a-z0-9-]+(\/[a-z0-9-]+)?\.(json|html)$/;

export class LocalGenie {
  constructor(root) {
    this.root = root;
    this.home = path.join(root, 'genie');
    this.saves = path.join(root, 'checkpoints');
  }

  room(id) { return new LocalGenie(path.join(this.root, id)); }

  #file(name) {
    if (!SAFE.test(name)) throw new Error(`Bad genie file name: ${name}`);
    return path.join(this.home, name);
  }

  async read(name) {
    try {
      return await readFile(this.#file(name), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async write(name, text) {
    const file = this.#file(name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(`${file}.tmp`, text);
    await rename(`${file}.tmp`, file);
  }

  async checkpoint() {
    const id = `c${Date.now().toString(36)}`;
    await mkdir(this.home, { recursive: true });
    await cp(this.home, path.join(this.saves, id), { recursive: true });
    return id;
  }

  async restore(id) {
    if (!/^c[a-z0-9]+$/.test(id)) throw new Error(`Bad checkpoint: ${id}`);
    const staged = `${this.home}.next`;
    await rm(staged, { recursive: true, force: true });
    await cp(path.join(this.saves, id), staged, { recursive: true });
    await rm(this.home, { recursive: true, force: true });
    await rename(staged, this.home);
  }
}

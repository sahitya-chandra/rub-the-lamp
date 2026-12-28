// Everything the Lamp decides: it owns the wish ledger and the checkpoints, so
// it still knows what happened after the genie has been made to forget.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.js';
import { line } from '../public/lines.js';
import { checkHtml } from './widget.js';
import { toUtc, validZone, wallClock } from './time.js';

const EMPTY = { widgets: [], theme: null, reminders: [], memory: [], recent: [] };
const MAKES = ['widget', 'theme', 'reminder'];
const TAKE_BACK = /^\W*(?:(?:genie|please|ok(?:ay)?|no+|wait|oh)\W+)*(?:i\s+(?:want\s+to\s+)?take\s+(?:it|that)\s+back|undo(?:\s+(?:it|that))?)\W*$/i;
// Said often, and not worth paying Claude to answer.
const GREETING = /^\W*(?:(?:hi+|hey+|hello+|hiya|yo|hola|namaste|good (?:morning|afternoon|evening))(?:\W+(?:genie|there|lamp))?|genie)\W*$/i;
const THANKS = /^\W*(?:thanks?|thank you|thx|ty|cheers|nice|cool|great|lovely|awesome|wow)(?:\W+(?:genie|so much|a lot|you))?\W*$/i;
export const costsNothing = (text) => [TAKE_BACK, GREETING, THANKS].some((said) => said.test(String(text ?? '').trim()));
const id = () => randomBytes(5).toString('hex');

export class Lamp {
  constructor({ genie, dir, ask, trialMs = 45_000, log = console }) {
    Object.assign(this, { genie, ask, trialMs, log });
    this.ledgerFile = path.join(dir, 'ledger.json');
    this.job = null;
    this.busy = false;
  }

  async init() {
    try {
      this.ledger = JSON.parse(await readFile(this.ledgerFile, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.ledger = { wishes: [], rung: [] };
    }
  }

  async state() {
    const raw = await this.genie.read('state.json');
    return raw ? { ...structuredClone(EMPTY), ...JSON.parse(raw) } : structuredClone(EMPTY);
  }

  async #saveLedger() {
    await mkdir(path.dirname(this.ledgerFile), { recursive: true });
    await writeFile(`${this.ledgerFile}.tmp`, JSON.stringify(this.ledger, null, 2));
    await rename(`${this.ledgerFile}.tmp`, this.ledgerFile);
  }

  #lastWish() { return this.ledger.wishes.findLast((w) => w.status === 'granted'); }

  async view() {
    const { widgets, theme, reminders } = await this.state();
    const last = this.#lastWish();
    return {
      widgets, theme,
      reminders: reminders.filter((r) => !this.ledger.rung.includes(r.id)),
      lastWish: last ? { text: last.text, losesSaves: Boolean(last.savedSince) } : null,
      job: this.busy ? this.job?.id ?? null : null,
    };
  }

  #start(phase, text, work) {
    if (this.busy) throw new UserError('The genie is still busy with your last wish.', 409);
    this.busy = true;
    const job = { id: id(), phase, text, started: Date.now(), attempt: 1, draft: null, stop: new AbortController() };
    this.job = job;
    work(job)
      .catch((err) => {
        if (job.stop.signal.aborted) return Object.assign(job, { phase: 'cancelled', say: line('cancelled') });
        this.log.error(err);
        Object.assign(job, { phase: 'failed', say: 'My lamp flickered and I lost the thread. Nothing has changed. Ask me again.' });
      })
      .finally(() => { this.busy = false; });
    return job;
  }

  wish(text, zone) {
    text = String(text ?? '').trim();
    if (!text) throw new UserError('Tell the genie what you wish for.');
    if (text.length > 400) throw new UserError('Keep each wish under 400 characters.');
    if (TAKE_BACK.test(text)) return this.takeBack();
    const quip = GREETING.test(text) ? 'greeting' : THANKS.test(text) ? 'thanks' : null;
    if (quip) return this.#start('thinking', text, async (job) => { Object.assign(job, { phase: 'done', kind: 'chat', say: line(quip) }); });
    if (!validZone(zone)) zone = 'UTC';
    return this.#start('thinking', text, (job) => this.#grant(job, text, zone));
  }

  async #grant(job, text, zone) {
    // Save the genie as soon as we know something will change, while Claude is
    // still writing, so the safety net costs no time. Chatting needs none.
    let saving;
    const save = () => {
      saving ??= this.genie.checkpoint(`before: ${text.slice(0, 60)}`);
      saving.catch(() => {});
      return saving;
    };
    const state = await this.state();
    const now = wallClock(new Date(), zone);
    let answer;
    let failure = null;
    for (let attempt = 1; ; attempt++) {
      Object.assign(job, { phase: 'thinking', attempt, draft: null });
      answer = await this.ask({
        wish: text, zone, now, state, failure,
        signal: job.stop.signal, onProgress: (draft) => { job.draft = draft; if (MAKES.includes(draft.kind)) save(); },
      });
      const error = answer.kind === 'widget' ? await this.#trial(job, answer.html) : this.#check(answer, zone);
      if (!error) break;
      this.log.warn(`Attempt ${attempt} at "${text}" failed: ${error}`);
      if (attempt === 2) {
        answer = { kind: 'refuse', say: 'I tried that twice and it came out cursed both times. Ask me for something a little simpler.' };
        break;
      }
      failure = { error, html: answer.html ?? '(none)' };
    }

    job.stop.signal.throwIfAborted();
    const makes = MAKES.includes(answer.kind);
    const wish = { id: id(), text, kind: answer.kind, at: new Date().toISOString(), status: 'refused' };
    // The conversation lives with the genie, so a rewind wipes that too.
    state.recent = [...state.recent, { user: text, genie: answer.say }].slice(-4);
    if (answer.memory && answer.kind !== 'refuse') state.memory = [...state.memory, answer.memory].slice(-20);
    if (makes) {
      job.phase = 'granting';
      wish.checkpoint = await save();
      if (answer.kind === 'widget') {
        await this.genie.write(`widgets/${wish.id}.html`, answer.html);
        state.widgets.push({ id: wish.id, title: answer.title || 'A wish' });
      } else if (answer.kind === 'theme') {
        state.theme = answer.theme;
      } else {
        state.reminders.push({ id: wish.id, at: toUtc(answer.remindAt, zone).toISOString(), text: answer.remindText });
      }
      wish.status = 'granted';
    }
    await this.genie.write('state.json', JSON.stringify(state));
    if (answer.kind !== 'chat') {
      this.ledger.wishes.push(wish);
      await this.#saveLedger();
    }
    Object.assign(job, { phase: 'done', kind: answer.kind, say: answer.say, widget: answer.kind === 'widget' ? wish.id : null });
  }

  #check(answer, zone) {
    if (answer.kind === 'theme' && !['wall', 'yarn', 'accent'].every((c) => /^#[0-9a-f]{6}$/i.test(answer.theme?.[c]))) return 'theme needs wall, yarn and accent, each a colour like #a3174a.';
    if (answer.kind === 'reminder') {
      const at = answer.remindAt && toUtc(answer.remindAt, zone);
      if (!at || !answer.remindText) return 'remindAt and remindText are both required.';
      if (at <= new Date()) return 'remindAt is in the past. Pick a future time.';
    }
    return null;
  }

  // The browser that made the wish runs the widget in a hidden sealed frame and reports back.
  async #trial(job, html) {
    const broken = checkHtml(html);
    if (broken) return broken;
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ gone: true }), this.trialMs);
      job.stop.signal.addEventListener('abort', () => { clearTimeout(timer); resolve({ gone: true }); }, { once: true });
      Object.assign(job, { phase: 'trial', trial: id(), html, report: (r) => { clearTimeout(timer); resolve(r); } });
    });
    delete job.html;
    delete job.report;
    if (result.gone) throw new Error('No browser reported on the trial; the page was probably closed.');
    return result.ok ? null : String(result.error || 'It rendered nothing.').slice(0, 500);
  }

  trialPage(trial) { return this.job?.trial === trial ? this.job.html ?? null : null; }

  reportTrial(trial, result) {
    if (this.job?.trial !== trial || !this.job.report) throw new UserError('That trial is over.', 410);
    this.job.report(result);
  }

  takeBack() {
    const wish = this.#lastWish();
    if (!wish) throw new UserError('There is no wish to take back.');
    const say = line('rewound');
    const job = this.#start('rewinding', wish.text, async (job) => {
      await this.genie.restore(wish.checkpoint);
      wish.status = 'taken back';
      await this.#saveLedger();
      Object.assign(job, { phase: 'done', kind: 'rewind', say });
    });
    // Known early, so the page can have the voice ready by the time it is over.
    job.say ??= say;
    return job;
  }

  jobView(jobId) {
    if (this.job?.id !== jobId) throw new UserError('That wish is no longer in progress.', 404);
    const { id: jid, phase, kind, say, trial, widget, text, attempt, draft, started } = this.job;
    return {
      id: jid, phase, kind, say, widget, text, attempt, draft,
      seconds: Math.round((Date.now() - started) / 1000),
      trial: phase === 'trial' ? trial : undefined,
    };
  }

  cancel(jobId) {
    this.jobView(jobId);
    if (!['thinking', 'trial'].includes(this.job.phase)) throw new UserError('Too late to stop that one.', 409);
    this.job.stop.abort();
  }

  async #owned(widget) {
    if (!(await this.state()).widgets.some((w) => w.id === widget)) throw new UserError('No such wish.', 404);
  }

  async widgetHtml(widget) { await this.#owned(widget); return this.genie.read(`widgets/${widget}.html`); }

  async loadData(widget) { await this.#owned(widget); return (await this.genie.read(`data/${widget}.json`)) ?? 'null'; }

  async saveData(widget, value) {
    if (this.busy && this.job.phase === 'rewinding') throw new UserError('The genie is rewinding.', 409);
    const text = JSON.stringify(value ?? null);
    if (text.length > 20_000) throw new UserError('That is too much for one wish to remember.', 413);
    await this.#owned(widget);
    await this.genie.write(`data/${widget}.json`, text);
    const last = this.#lastWish();
    if (last && last.id !== widget && !last.savedSince) {
      last.savedSince = true;
      await this.#saveLedger();
    }
  }

  // The page rings a reminder and says so here. The ledger is not on the genie's
  // computer, so a rewind never makes the same one ring twice.
  async rang(reminder) {
    if (!(await this.state()).reminders.some((r) => r.id === reminder) || this.ledger.rung.includes(reminder)) return;
    this.ledger.rung.push(reminder);
    await this.#saveLedger();
  }
}

// Deepgram through the Lamp when it is connected, the browser's own voice when not.
let server = false;
let muted = false;
let ctx;
let stopTalking = () => {};

export const setVoice = (options) => {
  if ('server' in options) server = options.server;
  if ('muted' in options) { muted = options.muted; if (muted) hush(); }
};
export const canTalk = () => server || 'speechSynthesis' in window;
export const hush = () => stopTalking();

// Phones only allow sound that begins with a touch, so open the channel early.
export function unlockAudio() {
  ctx ??= window.AudioContext && new AudioContext();
  if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
}

// How loud the voice is at a moment, from 0 to 1, so the mouth can follow it.
function loudness(sound) {
  const wave = sound.getChannelData(0);
  const span = Math.round(sound.sampleRate * .04);
  const levels = [];
  for (let from = 0; from < wave.length; from += span) {
    let sum = 0;
    const to = Math.min(from + span, wave.length);
    for (let i = from; i < to; i++) sum += wave[i] ** 2;
    levels.push(Math.sqrt(sum / (to - from)));
  }
  const loudest = levels.reduce((a, b) => Math.max(a, b), .001);
  const at = (seconds) => Math.min(1, (levels[Math.floor(seconds * sound.sampleRate / span)] ?? 0) / loudest * 1.4);
  // Recordings open with up to a second of nothing, which is worth skipping.
  const firstWord = Math.max(0, levels.findIndex((l) => l > loudest * .01) * .04 - .08);
  return { at, firstWord };
}

// Asks for the voice ahead of time, as soon as the words are known.
const made = new Map();
export function prepare(text) {
  if (muted || !server) return null;
  if (!made.has(text)) {
    if (made.size >= 20) made.delete(made.keys().next().value);
    const sound = fetch('/api/speak', { method: 'POST', body: JSON.stringify({ text }), signal: AbortSignal.timeout(8000) })
      .then((res) => { if (!res.ok) throw new Error('no voice'); return res.arrayBuffer(); });
    sound.catch(() => made.delete(text));
    made.set(text, sound);
  }
  return made.get(text);
}

// Fetching the voice takes a moment, so onStart is called when the sound itself
// begins. onLevel then follows it, or is never called when there is nothing to follow.
export async function talk(text, { onStart = () => {}, onLevel = () => {} } = {}) {
  hush();
  let quiet = false;
  let finish;
  const over = new Promise((resolve) => { finish = resolve; });
  stopTalking = () => { quiet = true; finish(); };
  const readingTime = Math.min(9000, 900 + text.length * 55);

  const inSilence = () => { if (!quiet) { onStart(); setTimeout(finish, readingTime); } };

  if (muted) inSilence();
  else if (server && ctx?.state === 'running') {
    try {
      const sound = await ctx.decodeAudioData((await prepare(text)).slice(0));
      if (quiet) return;
      const source = new AudioBufferSourceNode(ctx, { buffer: sound });
      source.connect(ctx.destination);
      source.onended = () => { quiet = true; finish(); };
      stopTalking = () => { quiet = true; source.stop(); finish(); };
      const { at, firstWord } = loudness(sound);
      const begins = ctx.currentTime + .03;
      source.start(begins, firstWord);
      let started = false;
      const follow = () => {
        if (quiet) return;
        // Speakers, and wireless ones above all, are heard a little after the clock says.
        const heard = ctx.currentTime - begins - (ctx.outputLatency || 0);
        if (heard >= 0) {
          if (!started) { started = true; onStart(); }
          onLevel(at(firstWord + heard));
        }
        if (firstWord + heard < sound.duration) requestAnimationFrame(follow);
      };
      follow();
    } catch {
      inSilence();
    }
  } else if (!server && 'speechSynthesis' in window) {
    const line = new SpeechSynthesisUtterance(text);
    Object.assign(line, { pitch: .6, rate: .95, onstart: () => { if (!quiet) onStart(); }, onend: finish, onerror: finish });
    stopTalking = () => { quiet = true; speechSynthesis.cancel(); finish(); };
    speechSynthesis.speak(line);
    setTimeout(finish, readingTime + 5000);
  } else inSilence();
  await over;
}

export async function record(limit = 12_000) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const parts = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  const done = new Promise((resolve) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(parts, { type: recorder.mimeType || 'audio/webm' }));
    };
  });
  recorder.start();
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  setTimeout(stop, limit);
  return { stop, done };
}

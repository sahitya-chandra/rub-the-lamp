// Deepgram, reached through Fly's connector gateway. The gateway adds the
// credentials, so no key is ever present on this computer.
const DEEPGRAM = process.env.LAMP_DEEPGRAM_URL;
const VOICE = process.env.LAMP_VOICE || 'aura-2-zeus-en';

export const hasVoice = Boolean(DEEPGRAM);

async function call(url, init, what) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${what} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

// The longer the line, the longer Deepgram takes to begin. So a line is spoken in
// parts, side by side, and joined. A few words alone come out as a mumble, so short
// sentences stay with their neighbours.
const ENOUGH = 40;
export function parts(text) {
  const out = [];
  for (const sentence of text.trim().split(/(?<=[a-z)”"'][.!?…]+)\s+(?=[“"'(]*[A-Z0-9])/)) {
    if (out.length && (out.at(-1).length < ENOUGH || sentence.length < ENOUGH)) out.push(`${out.pop()} ${sentence}`);
    else out.push(sentence);
  }
  return out;
}

const spoken = new Map();
function part(text) {
  if (!spoken.has(text)) {
    if (spoken.size >= 150) spoken.delete(spoken.keys().next().value);
    const sound = call(`${DEEPGRAM}/v1/speak?model=${VOICE}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
    }, 'Deepgram').then(async (res) => Buffer.from(await res.arrayBuffer()));
    spoken.set(text, sound);
    sound.catch(() => spoken.delete(text));
  }
  return spoken.get(text);
}

export const speak = async (text) => Buffer.concat(await Promise.all(parts(text).map(part)));

export async function listen(audio, type) {
  const res = await call(`${DEEPGRAM}/v1/listen?model=nova-3&smart_format=true`, {
    method: 'POST', headers: { 'content-type': type }, body: audio,
  }, 'Deepgram');
  return (await res.json()).results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '';
}

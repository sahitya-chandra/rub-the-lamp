// Reads the genie's half-written answer, so the page can show real progress.
function partialString(json, key) {
  const start = new RegExp(`"${key}"\\s*:\\s*"`).exec(json);
  if (!start) return null;
  const rest = json.slice(start.index + start[0].length);
  const body = /^(?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*/.exec(rest)[0];
  try {
    return { text: JSON.parse(`"${body}"`), complete: rest[body.length] === '"' };
  } catch {
    return null;
  }
}

export function peek(json) {
  const whole = (key) => { const s = partialString(json, key); return s?.complete ? s.text : undefined; };
  const html = partialString(json, 'html')?.text;
  return { kind: whole('kind'), title: whole('title'), lines: html ? html.split('\n').length : 0 };
}

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Sealed frames cannot fetch anything, so the page font travels inside them.
const FONT = readFileSync(new URL('../public/fonts/baloo-2.woff2', import.meta.url)).toString('base64');

export const MAX_HTML = 60_000;

// Catches syntax errors before the browser trial. Compiles only, never runs.
export function checkHtml(html) {
  if (typeof html !== 'string' || !html.trim()) return 'The html was empty.';
  if (html.length > MAX_HTML) return `The html was ${html.length} characters; the limit is ${MAX_HTML}.`;
  for (const [, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(attrs)) return 'Scripts must be inline.';
    try {
      new vm.Script(/type\s*=\s*["']?module/i.test(attrs) ? `(async()=>{${code}\n})` : code);
    } catch (err) {
      return `Script error: ${err.message}`;
    }
  }
  return null;
}

// Applied by the browser even if someone opens the widget URL directly.
export const WIDGET_CSP = [
  'sandbox allow-scripts', "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
  'img-src data:', 'font-src data:', 'media-src data:', "form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'",
].join('; ');

const SHIM = `<script>(() => {
  const send = (type, extra) => parent.postMessage({ lamp: type, ...extra }, '*');
  const waiting = new Map();
  let n = 0;
  addEventListener('message', (e) => {
    if (e.source !== parent || !waiting.has(e.data?.reply)) return;
    waiting.get(e.data.reply)(e.data.value ?? null);
    waiting.delete(e.data.reply);
  });
  const call = (type, extra) => new Promise((done) => { const id = ++n; waiting.set(id, done); send(type, { id, ...extra }); });
  window.lamp = { load: () => call('load'), save: (value) => call('save', { value: JSON.parse(JSON.stringify(value ?? null)) }) };
  addEventListener('error', (e) => send('error', { error: String(e.message || 'Something failed to load') }));
  addEventListener('unhandledrejection', (e) => send('error', { error: String(e.reason?.message || e.reason) }));
  addEventListener('DOMContentLoaded', () => {
    const size = () => send('size', { height: Math.ceil(document.body.getBoundingClientRect().height) });
    new ResizeObserver(size).observe(document.body);
    setTimeout(() => { size(); send('ready', { height: document.body.getBoundingClientRect().height }); }, 700);
  });
})();</script>`;

export function widgetPage(html) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<style>@font-face{font-family:"Baloo 2";src:url(data:font/woff2;base64,${FONT}) format("woff2");font-weight:400 800}*{box-sizing:border-box}html{background:#fff8e7}body{margin:0;padding:14px;overflow-x:hidden;background:#fff8e7;color:#3a0f2b;font:500 17px/1.4 "Baloo 2","Trebuchet MS",system-ui,sans-serif}button,input,select,textarea{font:inherit;color:inherit}</style>
${SHIM}</head><body>${html}</body></html>`;
}

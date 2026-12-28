#!/usr/bin/env bash
# Runs the lamp on this computer with the real voice. Deepgram's key stays with Fly's
# connector, which only a Sprite can reach, so voice requests go through the lamp Sprite
# for as long as this runs. Thinking is done by your own Claude Code, not the lamp's credit.
set -euo pipefail
cd "$(dirname "$0")/.."
ORG="${ORG:-personal}"; SPRITE="${SPRITE:-lamp}"; FLY="${FLY:-$(command -v fly || echo "$HOME/.fly/bin/fly")}"
RELAY='
const http = require("node:http");
const to = new URL(process.env.LAMP_DEEPGRAM_URL);
http.createServer((req, res) => {
  const out = http.request({ host: to.hostname, port: to.port || 80, method: req.method, path: to.pathname + req.url, headers: { ...req.headers, host: to.host } }, (back) => {
    res.writeHead(back.statusCode, back.headers); back.pipe(res);
  });
  out.on("error", () => res.destroy());
  req.pipe(out);
}).listen(8099, "127.0.0.1");
process.stdin.resume().on("end", () => process.exit());
'
trap 'kill $(jobs -p) 2>/dev/null' EXIT
sleep infinity | "$FLY" sprites exec -o "$ORG" -s "$SPRITE" --stdin --no-port-forward -- sh -lc 'set -a; . ~/lamp.env; exec node -e "$0"' "$RELAY" &
"$FLY" sprites proxy -o "$ORG" -s "$SPRITE" 8099:8099 &
LAMP_DEEPGRAM_URL=http://127.0.0.1:8099 LAMP_SHARE_USD="${LAMP_SHARE_USD:-5}" node lamp/src/server.js

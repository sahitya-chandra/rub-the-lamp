#!/usr/bin/env bash
# Sends the app to the Lamp Sprite and restarts it. Every version gets its own folder,
# and ~/current points at the live one. Secrets live only on the Sprite, in ~/lamp.env.
set -euo pipefail
cd "$(dirname "$0")/.."
ORG="${ORG:-personal}"; SPRITE="${SPRITE:-lamp}"; FLY="${FLY:-$(command -v fly || echo "$HOME/.fly/bin/fly")}"
tar -cz package.json package-lock.json lamp/src lamp/public | "$FLY" sprites exec -o "$ORG" -s "$SPRITE" --stdin --no-port-forward --timeout 90s -- sh -lc '
set -e
new=~/releases/$(date +%Y%m%d-%H%M%S)
mkdir -p "$new" && tar -xzf - -C "$new" && (cd "$new" && npm ci --omit=dev --silent --no-audit --no-fund) && ln -sfn "$new" ~/current
cat > ~/start.sh <<"S"
#!/bin/sh
set -a; . "$HOME/lamp.env"; set +a
cd "$HOME/current" && exec node lamp/src/server.js
S
[ -f ~/lamp.env ] || { echo "No ~/lamp.env yet: app uploaded, not started"; exit 0; }
# A Sprite starts with an "http" entry that has a port but no command, so always register ours.
sprite-env service register http --port 8080 --protocol http --restart always -- /bin/sh "$HOME/start.sh" >/dev/null
# A restart is only queued, and can get lost. So look for a server running from the new
# folder, not just for an answer, which could still come from the old one.
for try in 1 2 3; do
  sprite-env services restart http >/dev/null
  for i in $(seq 32); do
    sleep .25
    ls -l /proc/[0-9]*/cwd 2>/dev/null | grep -qF "$new" && curl -fsS -o /dev/null http://localhost:8080/ 2>/dev/null && echo "The lamp is on, running ${new##*/}" && exit 0
  done
done
echo "The lamp did not start:"; sprite-env services logs http --lines 30; exit 1'

#!/usr/bin/env bash
# Go/no-go check for "I take it back": can we rewind a Sprite from outside,
# does everything written since the checkpoint disappear, and how long does it take?
#
# Usage: scripts/rewind-test.sh <org-slug> [rounds]
set -euo pipefail

ORG="${1:?usage: rewind-test.sh <org-slug> [rounds]}"
ROUNDS="${2:-3}"
SPRITE="lamp-rewind-test"
FLY="${FLY:-$(command -v fly || echo "$HOME/.fly/bin/fly")}"

now() { date +%s.%N; }
since() { awk -v a="$1" -v b="$(now)" 'BEGIN { printf "%.1f", b - a }'; }
in_sprite() { "$FLY" sprites exec -o "$ORG" -s "$SPRITE" --no-stdin --no-port-forward --timeout 60s -- sh -lc "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

if "$FLY" sprites info -o "$ORG" -s "$SPRITE" >/dev/null 2>&1; then
  echo "Reusing $SPRITE"
else
  t=$(now)
  "$FLY" sprites create -o "$ORG" --skip-console "$SPRITE" >/dev/null
  echo "create: $(since "$t")s"
fi
"$FLY" sprites spend-limit set -o "$ORG" "$SPRITE" 1 >/dev/null
echo "spend limit: \$1/month"

in_sprite 'mkdir -p ~/genie && echo tidy > ~/genie/page && echo "knows: exam countdown" > ~/genie/memory && rm -f ~/genie/pirates && sync'

for i in $(seq "$ROUNDS"); do
  t=$(now)
  out=$("$FLY" sprites checkpoint create -o "$ORG" -s "$SPRITE" --comment "before wish $i" --json)
  ckpt=$(grep -oE '\bv[0-9]+\b' <<<"$out" | tail -n1) || fail "no checkpoint ID in: $out"
  save=$(since "$t")

  in_sprite 'echo PIRATES > ~/genie/page; echo "knows: pirates" >> ~/genie/memory; echo arr > ~/genie/pirates; sync'
  # Confirm the damage is real, otherwise a broken restore could look like a pass.
  before=$(in_sprite 'cat ~/genie/page; ls ~/genie')
  grep -q PIRATES <<<"$before" || fail "the bad wish was never written"

  t=$(now)
  "$FLY" sprites restore -o "$ORG" -s "$SPRITE" --yes "$ckpt" >/dev/null
  cmd=$(since "$t")
  after=""
  for _ in $(seq 10); do
    after=$(in_sprite 'cat ~/genie/page ~/genie/memory; ls ~/genie' 2>/dev/null) && break
    sleep 1
  done
  total=$(since "$t")

  [ -n "$after" ] || fail "Sprite did not come back after restoring $ckpt"
  if grep -qi pirates <<<"$after"; then fail "pirates survived the rewind: $after"; fi
  grep -q tidy <<<"$after" || fail "original page is missing: $after"
  grep -q "exam countdown" <<<"$after" || fail "original memory is missing: $after"
  echo "round $i ($ckpt): save ${save}s, restore command ${cmd}s, usable again after ${total}s - PASS"
done
echo "ALL $ROUNDS ROUNDS PASSED"

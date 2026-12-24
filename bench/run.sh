#!/bin/bash
# bash run.sh <sqlite|pg> <server>...     servers: blood node bun, by-hand (sqlite only), node-cache, node-argon2id bun-argon2id
# Needs blood, bun, node, wrk, taskset and four cores. For pg, set PG_URL to a scratch database: it is emptied.
# The server gets cores 0 to 2, wrk gets core 3. SEC and ROUNDS change the length.
# CHECK=1 checks the answers instead of timing them (sqlite, not by-hand).
set -u; cd "$(dirname "$0")"; HERE=$PWD; SEC=${SEC:-8}; ROUNDS=${ROUNDS:-3}; DB=$1; shift; export NODE_ENV=production
if [ "$DB" = pg ]; then : "${PG_URL:?}"; else unset PG_URL; fi
[ -x blood/server ] || (cd blood && blood pkg lock && blood build app.main -o server) || exit 1
[ -d better-auth/node_modules ] || (cd better-auth && npm install --no-audit --no-fund) || exit 1

stopit() { kill $PID 2>/dev/null; wait $PID 2>/dev/null; while ss -ltn | grep -q ':3000 '; do sleep .2; done; }
rss() { awk '/VmRSS/{printf "%d", $2/1024}' /proc/$PID/status; }
ticks() { awk '{print $14+$15}' /proc/$PID/stat; }
measure() { # name, path, connections, script
  local before out after; before=$(ticks)
  out=$(taskset -c 3 wrk -t1 -c"$3" -d"${SEC}s" --latency -s "$4" "http://localhost:3000$2" 2>&1); after=$(ticks)
  echo "$DB $K r$R $1 $(awk '/Requests\/sec/{printf "rps=%s ", $2} $1=="50%"{printf "p50=%s ", $2} $1=="99%"{printf "p99=%s ", $2} /Non-2xx/{printf "refused=%s ", $5}' <<<"$out")cpu=$(((after - before) / SEC))%"
}

for R in $(seq "$ROUNDS"); do for K in "$@"; do
  D=$(mktemp -d); unset CACHE ARGON2ID
  [ "$DB" = pg ] && psql "$PG_URL" -qc 'drop schema public cascade' -c 'create schema public' 2>/dev/null
  case $K in *-cache) export CACHE=1 ;; *-argon2id) export ARGON2ID=1 ;; esac
  BEGAN=$(date +%s%N)
  if [ "$K" = blood ] || [ "$K" = by-hand ]; then (cd "$D"; exec taskset -c 0-2 "$HERE/blood/server") >/dev/null 2>"$D/log" &
  else ln -s "$HERE/better-auth/node_modules" "$D/"; cp better-auth/server.mjs "$D/"; (cd "$D"; exec taskset -c 0-2 "${K%%-*}" server.mjs) >"$D/log" 2>&1 & fi
  PID=$!
  until curl -s -o /dev/null localhost:3000/plain; do sleep .005; kill -0 $PID || { cat "$D/log"; exit 1; }; done
  UP=$((($(date +%s%N) - BEGAN) / 1000000)); FIRST=$(rss)
  bun seed.ts "${K/by-hand/blood}" "$D/log" >"$D/seed" 2>&1 || { cat "$D/seed"; stopit; exit 1; }
  if [ "$K" = by-hand ]; then # It only checks sessions, so Blood Oath signs the people up.
    stopit; ln -s "$HERE/better-auth/node_modules" "$D/"; cp by-hand/server.mjs "$D/"; (cd "$D"; exec taskset -c 0-2 node server.mjs) >"$D/log" 2>&1 & PID=$!
    until curl -s -o /dev/null localhost:3000/plain; do sleep .005; kill -0 $PID || { cat "$D/log"; exit 1; }; done
    measure plain /plain 32 get.lua; measure page /me 32 get.lua; stopit; rm -rf "$D"; continue
  fi
  if [ -n "${CHECK:-}" ]; then bun check.ts "$K" "$D/app.db"; stopit; rm -rf "$D"; continue; fi
  API=/api/auth/get-session; [ "$K" = blood ] && API=/api/auth/session
  measure plain /plain 32 get.lua
  measure page /me 32 get.lua
  measure session $API 32 get.lua
  measure signin-8 /api/auth/sign-in/email 8 in.lua
  measure signin-1 /api/auth/sign-in/email 1 in.lua
  echo "$DB $K r$R startup=${UP}ms memory_first=${FIRST}MB memory_after=$(rss)MB"
  stopit; rm -rf "$D"
done; done

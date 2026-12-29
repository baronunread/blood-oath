#!/usr/bin/env bash
# setup-mongo.sh: install (if absent) and start a single-node MongoDB replica set for Blood Oath.
#
# Tested on Ubuntu 24.04 (noble), which has MongoDB 8.0 packages and no 7.0 packages.
# Use mongo:7 in Docker/CI for the 7.0 compatibility target; this script installs 8.0 on VMs.
#
# Idempotent: if our mongod (matching pidfile/data dir/port) or a healthy set already answers on
# MONGO_HOST, it reuses it. It never stops or kills a process it did not start.
#
# Environment:
#   MONGO_PORT=27017        port to listen on / connect to
#   MONGO_BIND_IP=127.0.0.1 bind address (loopback by default)
#   MONGO_REPLSET=rs0       replica set name
#   MONGO_HOST=127.0.0.1:$MONGO_PORT   address advertised in the replica set config and used by mongosh
#   MONGO_DATA=$HOME/mongo-data        dbpath
#   MONGO_LOG=$HOME/mongod.log         mongod log file
#   MONGO_PIDFILE=$MONGO_DATA/mongod.pid
#   MONGO_WAIT_SECONDS=60   bound on ping/init/primary wait
#   MONGO_INSTALL=1         install MongoDB 8.0 packages when mongod/mongosh are missing
#   MONGO_SERIES=8.0        MongoDB apt series to install (7.0 has no noble packages)
#   INIT_RS_JS=<dir>/init-rs.js        init script beside this file (override if moved)
set -euo pipefail

MONGO_PORT="${MONGO_PORT:-27017}"
MONGO_BIND_IP="${MONGO_BIND_IP:-127.0.0.1}"
MONGO_REPLSET="${MONGO_REPLSET:-rs0}"
MONGO_HOST="${MONGO_HOST:-127.0.0.1:${MONGO_PORT}}"
MONGO_DATA="${MONGO_DATA:-$HOME/mongo-data}"
MONGO_LOG="${MONGO_LOG:-$HOME/mongod.log}"
MONGO_PIDFILE="${MONGO_PIDFILE:-$MONGO_DATA/mongod.pid}"
MONGO_WAIT_SECONDS="${MONGO_WAIT_SECONDS:-60}"
MONGO_INSTALL="${MONGO_INSTALL:-1}"
MONGO_SERIES="${MONGO_SERIES:-8.0}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INIT_RS_JS="${INIT_RS_JS:-$HERE/init-rs.js}"

log() { printf '[setup-mongo] %s\n' "$*" >&2; }
die() { printf '[setup-mongo] ERROR: %s\n' "$*" >&2; exit 1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  command -v sudo >/dev/null 2>&1 || die "need root or sudo to install MongoDB"
  SUDO="sudo"
fi

install_mongo() {
  if command -v mongod >/dev/null 2>&1 && command -v mongosh >/dev/null 2>&1; then
    return 0
  fi
  if [ "$MONGO_INSTALL" != "1" ]; then
    die "mongod/mongosh not installed and MONGO_INSTALL=$MONGO_INSTALL"
  fi
  if [ -r /etc/os-release ]; then
    # shellcheck disable=SC1091
    . /etc/os-release
  fi
  local codename="${VERSION_CODENAME:-${UBUNTU_CODENAME:-}}"
  [ -n "$codename" ] || die "cannot determine Ubuntu codename from /etc/os-release"
  local arch
  arch="$(dpkg --print-architecture)"
  local repo="https://repo.mongodb.org/apt/ubuntu"
  local series="$MONGO_SERIES"
  log "installing MongoDB ${series} packages for Ubuntu ${codename}"
  $SUDO apt-get update -qq >/dev/null
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ca-certificates curl gnupg >/tmp/mongo-prereq.log 2>&1 || true
  command -v curl >/dev/null 2>&1 || { tail -20 /tmp/mongo-prereq.log >&2 || true; die "could not install ca-certificates curl gnupg"; }
  if ! curl -fsSI "${repo}/dists/${codename}/mongodb-org/${series}/multiverse/binary-${arch}/Packages.gz" >/dev/null 2>&1; then
    die "MongoDB ${series} has no apt packages for Ubuntu ${codename} (${arch}). MongoDB 7.0 supports up to jammy; use 8.0 on Ubuntu 24.04 VMs, or mongo:7 in Docker/CI."
  fi
  local keyring="/usr/share/keyrings/mongodb-server-${series}.gpg"
  curl -fsSL "https://www.mongodb.org/static/pgp/server-${series}.asc" | $SUDO gpg --dearmor --yes -o "$keyring"
  echo "deb [ arch=${arch} signed-by=${keyring} ] ${repo} ${codename}/mongodb-org/${series} multiverse" \
    | $SUDO tee "/etc/apt/sources.list.d/mongodb-org-${series}.list" >/dev/null
  $SUDO apt-get update -qq >/dev/null

  # On a systemd host the package's postinst starts the stock mongod (standalone, /var/lib/mongodb),
  # which would hold port 27017. Deny service starts just for this install, then restore.
  local policy="/usr/sbin/policy-rc.d"
  local made_policy=0
  cleanup_policy() {
    if [ "$made_policy" = 1 ]; then
      $SUDO rm -f "$policy" || true
    fi
  }
  trap cleanup_policy EXIT
  if [ ! -e "$policy" ]; then
    printf '#!/bin/sh\nexit 101\n' | $SUDO tee "$policy" >/dev/null
    $SUDO chmod +x "$policy"
    made_policy=1
  fi
  if ! $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mongodb-org-server mongodb-mongosh >/tmp/mongo-install.log 2>&1; then
    tail -20 /tmp/mongo-install.log >&2 || true
    die "apt-get install mongodb-org-server mongodb-mongosh failed"
  fi
  cleanup_policy
  made_policy=0
  trap - EXIT
  command -v mongod >/dev/null 2>&1 && command -v mongosh >/dev/null 2>&1 || die "MongoDB installed but mongod/mongosh are not on PATH"
}

probe_ping() {
  # Short, quiet ping against the exact host:port; does not require a replica set.
  timeout 5 mongosh --quiet --host "$MONGO_HOST" --eval 'const r = db.adminCommand({ping: 1}); if (r.ok !== 1) quit(1)' >/dev/null 2>&1
}

port_listener() {
  if command -v ss >/dev/null 2>&1; then
    ss -ltnp 2>/dev/null | awk -v p=":${MONGO_PORT}" '$4 ~ (p "$") { print }' || true
  fi
}

own_mongod() {
  # Print our live mongod PID when pidfile names a live mongod for our data dir and port.
  [ -f "$MONGO_PIDFILE" ] || return 1
  local pid
  pid="$(tr -dc '0-9' < "$MONGO_PIDFILE" 2>/dev/null || true)"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [ -r "/proc/${pid}/cmdline" ] || return 1
  local cmd
  cmd="$(tr '\0' ' ' < "/proc/${pid}/cmdline")"
  case "$cmd" in
    *mongod*"--dbpath ${MONGO_DATA} "*|*mongod*"--dbpath ${MONGO_DATA}") ;;
    *) return 1 ;;
  esac
  case "$cmd" in
    *"--port ${MONGO_PORT} "*) ;;
    *) return 1 ;;
  esac
  printf '%s\n' "$pid"
}

diagnose() {
  log "diagnostics for ${MONGO_HOST} (port ${MONGO_PORT})"
  if command -v ss >/dev/null 2>&1; then
    log "listening sockets: $(port_listener | tr '\n' ';')"
  fi
  if [ -f "$MONGO_PIDFILE" ]; then
    log "pidfile ${MONGO_PIDFILE}: $(cat "$MONGO_PIDFILE" 2>/dev/null || echo '<unreadable>')"
  fi
  if [ -f "$MONGO_LOG" ]; then
    log "last lines of ${MONGO_LOG}:"
    tail -20 "$MONGO_LOG" 2>/dev/null | cut -c1-400 >&2 || true
  else
    log "log file ${MONGO_LOG} does not exist"
  fi
}

main() {
  [ -f "$INIT_RS_JS" ] || die "init script not found: $INIT_RS_JS"
  install_mongo

  local pid=""
  if pid="$(own_mongod)"; then
    log "our mongod is already running (pid ${pid}, dbpath ${MONGO_DATA}, port ${MONGO_PORT})"
  else
    if [ -f "$MONGO_PIDFILE" ]; then
      local stale
      stale="$(cat "$MONGO_PIDFILE" 2>/dev/null || true)"
      log "removing stale pidfile ${MONGO_PIDFILE} (was '${stale}')"
      rm -f "$MONGO_PIDFILE"
    fi
    if probe_ping; then
      log "MongoDB already answers on ${MONGO_HOST}; reusing it without touching its process"
    else
      local held
      held="$(port_listener)"
      if [ -n "$held" ]; then
        diagnose
        die "port ${MONGO_PORT} is held by a process that does not answer as MongoDB; not touching it"
      fi
      mkdir -p "$MONGO_DATA" "$(dirname "$MONGO_LOG")"
      log "starting mongod --replSet ${MONGO_REPLSET} --bind_ip ${MONGO_BIND_IP} --port ${MONGO_PORT} --dbpath ${MONGO_DATA}"
      if ! mongod --replSet "$MONGO_REPLSET" --bind_ip "$MONGO_BIND_IP" --port "$MONGO_PORT" \
        --dbpath "$MONGO_DATA" --pidfilepath "$MONGO_PIDFILE" --logpath "$MONGO_LOG" --fork >/dev/null 2>&1; then
        diagnose
        die "mongod failed to start"
      fi
      pid="$(own_mongod || true)"
      log "started mongod${pid:+ (pid ${pid})}"
    fi
  fi

  # Wait for the server to answer, then let init-rs.js initiate (if needed) and wait for primary.
  local start="$SECONDS"
  local last=""
  while [ $((SECONDS - start)) -lt "$MONGO_WAIT_SECONDS" ]; do
    if probe_ping; then break; fi
    sleep 0.5
  done
  if ! probe_ping; then
    diagnose
    die "mongod did not answer on ${MONGO_HOST} within ${MONGO_WAIT_SECONDS}s"
  fi
  log "mongod answers on ${MONGO_HOST}; initializing/waiting for primary ${MONGO_REPLSET} (member ${MONGO_HOST})"
  if ! MONGO_REPLSET="$MONGO_REPLSET" MONGO_RS_HOST="$MONGO_HOST" MONGO_WAIT_MS="$((MONGO_WAIT_SECONDS * 1000))" \
      mongosh --quiet --host "$MONGO_HOST" --file "$INIT_RS_JS"; then
    diagnose
    die "replica set ${MONGO_REPLSET} did not become writable primary on ${MONGO_HOST}"
  fi
  local version
  version="$(mongosh --quiet --host "$MONGO_HOST" --eval 'db.version()' 2>/dev/null | tr -d '\r' || echo unknown)"
  log "ready: MongoDB ${version}, ${MONGO_REPLSET} primary on ${MONGO_HOST}"
  log "url: mongodb://${MONGO_HOST}/?replicaSet=${MONGO_REPLSET}"
}

main "$@"

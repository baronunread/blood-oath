// init-rs.js: idempotently initialize a single-member MongoDB replica set and wait for primary.
//
// Usage:
//   mongosh --quiet --host 127.0.0.1:27017 --file init-rs.js
//   docker exec mongo-ci mongosh --quiet --file /scripts/init-rs.js
//
// Environment (all optional):
//   MONGO_REPLSET   replica set name (default rs0)
//   MONGO_RS_HOST   member host:port written into the replica set config (default 127.0.0.1:27017)
//   MONGO_WAIT_MS   total wait for primary in milliseconds (default 60000)
//
// Exit code 0 only when hello().isWritablePrimary is true and the server belongs to MONGO_REPLSET.
// On failure it prints diagnostics and exits 1.

const replSet = (typeof process !== "undefined" && process.env.MONGO_REPLSET) || "rs0";
const memberHost = (typeof process !== "undefined" && process.env.MONGO_RS_HOST) || "127.0.0.1:27017";
const waitMs = parseInt((typeof process !== "undefined" && process.env.MONGO_WAIT_MS) || "60000", 10);
const deadline = Date.now() + (isNaN(waitMs) || waitMs < 0 ? 60000 : waitMs);

const admin = db.getSiblingDB("admin");

function sleepMs(ms) {
  // mongosh provides sleep(); fall back to a busy wait in unusual shells.
  if (typeof sleep === "function") {
    sleep(ms);
  } else {
    const until = Date.now() + ms;
    while (Date.now() < until) {}
  }
}

function remaining() {
  return deadline - Date.now();
}

function printDiag(tag, lastError) {
  print(`[init-rs] ${tag}`);
  try {
    const hello = admin.runCommand({ hello: 1 });
    print("[init-rs] hello: " + JSON.stringify(hello));
  } catch (e) {
    print("[init-rs] hello failed: " + e);
  }
  try {
    const status = admin.runCommand({ replSetGetStatus: 1 });
    print("[init-rs] replSetGetStatus: " + JSON.stringify({
      set: status.set,
      members: (status.members || []).map((m) => ({ name: m.name, stateStr: m.stateStr, health: m.health }))
    }));
  } catch (e) {
    print("[init-rs] replSetGetStatus failed: " + e);
  }
  if (lastError) print("[init-rs] last error: " + lastError);
}

// 1. Wait until the server answers ping. A replica set member that has not been initiated yet is fine.
let lastPingError = "";
let pinged = false;
while (remaining() > 0) {
  try {
    const pong = admin.runCommand({ ping: 1 });
    if (pong && pong.ok === 1) {
      pinged = true;
      break;
    }
    lastPingError = JSON.stringify(pong);
  } catch (e) {
    lastPingError = String(e);
  }
  sleepMs(500);
}
if (!pinged) {
  printDiag(`timed out after ${waitMs}ms waiting for MongoDB to answer ping`, lastPingError);
  quit(1);
}

// 2. Find out whether the replica set is already initiated. Only a server started with --replSet
//    answers replSetGetStatus; a standalone server (code 76) is refused, never reconfigured.
let needInitiate = false;
let statusError = "";
try {
  const status = admin.runCommand({ replSetGetStatus: 1 });
  if (status.set !== replSet) {
    printDiag(`server is in replica set "${status.set}", not "${replSet}"`);
    quit(1);
  }
} catch (e) {
  statusError = String(e);
  const code = e && e.code;
  if (code === 76 || /not running with --replSet|NoReplicationEnabled/i.test(statusError)) {
    printDiag("server was not started with --replSet; start it with --replSet " + replSet, statusError);
    quit(1);
  }
  if (code === 94 || /NotYetInitialized|not initialized/i.test(statusError)) {
    needInitiate = true;
  } else {
    printDiag("could not read replica set status", statusError);
    quit(1);
  }
}

if (needInitiate) {
  const config = { _id: replSet, members: [{ _id: 0, host: memberHost }] };
  try {
    const res = admin.runCommand({ replSetInitiate: config });
    if (!res || res.ok !== 1) {
      printDiag("replSetInitiate returned an error", JSON.stringify(res));
      quit(1);
    }
    print(`[init-rs] initiated replica set "${replSet}" with member ${memberHost}`);
  } catch (e) {
    const msg = String(e);
    // Another job step may have initiated it first; treat that as success and wait for primary below.
    if (!/already initialized|AlreadyInitialized/i.test(msg) && (!e || e.code !== 23)) {
      printDiag("replSetInitiate failed", msg);
      quit(1);
    }
  }
}

// 3. Wait until this member is the writable primary of the expected set.
let lastHello = null;
let lastError = "";
while (remaining() > 0) {
  try {
    const hello = admin.runCommand({ hello: 1 });
    lastHello = hello;
    if (hello && (hello.isWritablePrimary === true || hello.ismaster === true) && hello.setName === replSet) {
      print(`[init-rs] ${replSet} primary is ready at ${memberHost}`);
      quit(0);
    }
    lastError = `isWritablePrimary=${hello && hello.isWritablePrimary}, setName=${hello && hello.setName}, state=${hello && hello.setName ? "member" : "uninitiated"}`;
  } catch (e) {
    lastError = String(e);
  }
  sleepMs(500);
}
printDiag(`timed out after ${waitMs}ms waiting for "${replSet}" to elect a writable primary`, lastError);
print("[init-rs] last hello: " + JSON.stringify(lastHello));
quit(1);

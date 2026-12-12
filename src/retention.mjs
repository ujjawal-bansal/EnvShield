import fs from "node:fs";
import path from "node:path";
import { ensure, equal, newFile, token } from "./common.mjs";
import { verifyCheckpoint } from "./checkpoint.mjs";

// The custodian never receives the broker key. Only one canonical v1 record
// crosses the boundary. The broker authenticates it on the way back.
export function decodeCheckpoint(bytes) {
  ensure(bytes.length <= 512, "retained_record_too_large");
  const record = JSON.parse(bytes);
  const { version, store, event, signature, tag } = record ?? {};
  const digest = (s) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
  ensure(
    version === 1 && typeof store === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(store) &&
      Number.isSafeInteger(event) && event >= 0 &&
      (event === 0 ? signature === "" : digest(signature)) && digest(tag) &&
      bytes.equals(Buffer.from(JSON.stringify({ version, store, event, signature, tag }) + "\n")),
    "invalid_retained_record",
  );
  return record;
}

function requireReadOnly(file) {
  try {
    fs.accessSync(file, fs.constants.W_OK);
  } catch (err) {
    if (err.code === "EACCES" || err.code === "EROFS") return;
    throw err;
  }
  ensure(false, "retention_path_writable");
}

function custody(dir, publishing) {
  ensure(typeof dir === "string" && path.isAbsolute(dir) &&
    fs.realpathSync(dir) === dir, "canonical_retention_directory_required");
  const uid = process.getuid();
  const owner = fs.lstatSync(dir);
  ensure(uid !== 0 && uid === process.geteuid() &&
    (publishing ? owner.uid === uid : owner.uid !== uid), "separate_custodian_required");
  ensure(owner.isDirectory() && (owner.mode & 0o777) === 0o750,
    "retention_directory_permissions");
  // A broker-writable ancestor would allow replacing the whole directory.
  for (let p = dir; ; p = path.dirname(p)) {
    const stat = fs.lstatSync(p);
    ensure(stat.isDirectory() && (stat.uid === 0 || stat.uid === owner.uid) &&
      !(stat.mode & 0o022), "untrusted_retention_parent");
    if (!publishing) requireReadOnly(p);
    if (path.dirname(p) === p) break;
  }
  return owner;
}

function latest(dir, owner, publishing) {
  let event = -1;
  for (const name of fs.readdirSync(dir)) {
    if (/^\.pending-[A-Za-z0-9_-]{43}$/.test(name)) continue;
    const n = Number(/^(0|[1-9][0-9]{0,15})\.json$/.exec(name)?.[1]);
    ensure(Number.isSafeInteger(n), "unexpected_retention_entry");
    event = Math.max(event, n);
  }
  if (event < 0) return null;
  const file = path.join(dir, event + ".json");
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    ensure(stat.isFile() && stat.uid === owner.uid && stat.gid === owner.gid &&
      (stat.mode & 0o777) === 0o440 && stat.size <= 512, "unsafe_retained_checkpoint");
    if (!publishing) requireReadOnly(file);
    const record = decodeCheckpoint(fs.readFileSync(fd));
    ensure(record.event === event, "retained_event_mismatch");
    return record;
  } finally {
    fs.closeSync(fd);
  }
}

export function checkRetention(store, dir, previous = -1) {
  const record = latest(dir, custody(dir, false), false);
  ensure(record, "empty_retention_directory");
  ensure(record.event >= previous, "retained_checkpoint_regressed");
  return verifyCheckpoint(store, record).event;
}

// A single trusted publisher for each directory. Link only complete, synced
// files into the numbered history. No operation replaces a published record.
export function retainCheckpoint(dir, bytes) {
  const record = decodeCheckpoint(bytes);
  const owner = custody(dir, true);
  const previous = latest(dir, owner, true);
  if (previous) {
    ensure(record.store === previous.store, "retention_wrong_store");
    ensure(record.event >= previous.event, "retained_checkpoint_regressed");
    if (record.event === previous.event) {
      ensure(equal(JSON.stringify(record), JSON.stringify(previous)), "retained_event_conflict");
      return { event: record.event, added: false };
    }
  }
  const pending = path.join(dir, ".pending-" + token());
  newFile(pending, bytes);
  try {
    const fd = fs.openSync(pending, "r");
    try {
      ensure(fs.fstatSync(fd).gid === owner.gid, "retention_group_mismatch");
      fs.fchmodSync(fd, 0o440);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.linkSync(pending, path.join(dir, record.event + ".json"));
    const directory = fs.openSync(dir, "r");
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
  } finally { fs.unlinkSync(pending); }
  return { event: record.event, added: true };
}

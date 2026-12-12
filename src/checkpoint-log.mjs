import fs from "node:fs";
import path from "node:path";
import { Fault, ensure, equal, mac, newFile, tx } from "./common.mjs";
import { tailTag } from "./integrity.mjs";
import { checkRetention } from "./retention.mjs";

// One operator-provisioned file per store. Never recreate a missing log.
function location(store, file) {
  ensure(typeof file === "string" && file.length, "checkpoint_log_path_required");
  const parent = fs.realpathSync(path.dirname(file));
  const dir = fs.statSync(parent);
  ensure(
    dir.uid === process.getuid() && !(dir.mode & 0o077),
    "private_checkpoint_directory_required",
  );
  const target = path.join(parent, path.basename(file));
  for (const other of [store.home, store.keyFile && path.dirname(store.keyFile)]) {
    if (!other) continue;
    ensure(
      path.relative(fs.realpathSync(other), target).startsWith(".." + path.sep),
      "checkpoint_log_requires_separate_storage",
    );
  }
  return target;
}

function head(store) {
  const { uuid, tail } = store.one("SELECT uuid,tail FROM integrity WHERE id=1");
  const row = store.one("SELECT id,signature FROM events ORDER BY id DESC LIMIT 1");
  const event = row?.id ?? 0, signature = row?.signature ?? "";
  ensure(equal(tail, tailTag(store.logKey, event, signature)), "audit_integrity_failed");
  return { store: uuid, event, signature };
}

function record(key, point, previous) {
  const { store, event, signature } = point;
  const tag = mac(key, JSON.stringify(["checkpoint-log/1", store, event, signature, previous]));
  return { version: 1, store, event, signature, previous, tag };
}

export function initCheckpointLog(store, file) {
  const target = location(store, file);
  return tx(store.db, () => {
    ensure(store.verifyAudit(), "audit_integrity_failed");
    const point = head(store);
    newFile(target, JSON.stringify(record(store.logKey, point, "")) + "\n");
    return { event: point.event, file: target };
  });
}

// Recheck the entire chain on every open. A live process checks its last
// authenticated line and any subsequent appends from other broker processes.
function readTail(fd, stat, cached, store, current) {
  let cursor = cached?.size ?? 0, last = cached?.last;
  if (cached) {
    ensure(
      stat.ino === cached.ino && stat.dev === cached.dev && stat.size >= cursor,
      "checkpoint_log_replaced",
    );
    const expected = JSON.stringify(last) + "\n";
    const bytes = Buffer.alloc(expected.length);
    ensure(
      fs.readSync(fd, bytes, 0, bytes.length, cursor - bytes.length) === bytes.length &&
        bytes.toString("latin1") === expected,
      "checkpoint_log_changed",
    );
  }
  const chunk = Buffer.alloc(Math.min(16384, stat.size - cursor));
  let pending = "";
  while (cursor < stat.size) {
    const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - cursor), cursor);
    ensure(n > 0, "incomplete_checkpoint_log");
    cursor += n;
    const lines = (pending + chunk.toString("latin1", 0, n)).split("\n");
    pending = lines.pop();
    ensure(pending.length < 512, "invalid_checkpoint_log");
    for (const line of lines) {
      let item;
      try { item = JSON.parse(line); }
      catch { throw new Fault("invalid_checkpoint_log"); }
      ensure(
        item?.version === 1 && Number.isSafeInteger(item.event) &&
          item.event > (last?.event ?? -1) && item.store === current.store &&
          typeof item.signature === "string" &&
          (item.event === 0 ? item.signature === "" : /^[a-f0-9]{64}$/.test(item.signature)),
        "invalid_checkpoint_log",
      );
      const expected = record(store.logKey, item, last?.tag ?? "");
      ensure(equal(line, JSON.stringify(expected)), "invalid_checkpoint_log");
      last = expected;
    }
  }
  ensure(!pending && last, "incomplete_checkpoint_log");
  const signature = last.event === 0 ? "" :
    store.one("SELECT signature FROM events WHERE id=?", last.event)?.signature;
  ensure(
    last.store === current.store && equal(last.signature, signature),
    "checkpoint_history_mismatch",
  );
  return last;
}

export class CheckpointLog {
  constructor(store, file, retainedDir) {
    this.store = store;
    this.file = location(store, file);
    this.retainedDir = retainedDir;
  }

  // All publishers serialize via the writer lock on the *same* SQLite database.
  // The staged recovery copy may only validate an existing log.
  sync(publish) {
    const { store, file } = this;
    ensure(store.db.isTransaction, "checkpoint_transaction_required");
    const flags = fs.constants;
    const mode = publish ? flags.O_RDWR | flags.O_APPEND : flags.O_RDONLY;
    const fd = fs.openSync(file, mode | flags.O_NOFOLLOW | flags.O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      ensure(
        stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() &&
          !(stat.mode & 0o077) && Number.isSafeInteger(stat.size),
        "private_checkpoint_log_required",
      );
      const point = head(store);
      // Check the independently held database prefix before appending anything.
      // A simultaneous rollback of both local files must leave them untouched.
      if (this.retainedDir !== undefined)
        this.retainedThroughEvent = checkRetention(store, this.retainedDir, this.retainedThroughEvent);
      let last = readTail(fd, stat, this.cached, store, point);
      let size = stat.size;
      if (publish && point.event > last.event) {
        last = record(store.logKey, point, last.tag);
        const line = JSON.stringify(last) + "\n";
        ensure(fs.writeSync(fd, line) === line.length, "incomplete_checkpoint_write");
        fs.fsyncSync(fd);
        size += line.length;
      }
      this.cached = { ino: stat.ino, dev: stat.dev, size, last };
      const status = { throughEvent: last.event, currentEvent: point.event };
      if (this.retainedDir !== undefined) status.retainedThroughEvent = this.retainedThroughEvent;
      return status;
    } finally {
      fs.closeSync(fd);
    }
  }

  publish() {
    return tx(this.store.db, () => this.sync(true));
  }

  inspect() {
    return tx(this.store.db, () => this.sync(false));
  }
}

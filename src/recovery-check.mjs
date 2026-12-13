import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { ensure } from "./common.mjs";

// Keep queries independent of names in a supplied image. A schema change must
// be explicitly reviewed before reporting that the whole broker was compared.
const tables = [
  "events", "history", "integrity", "projects", "secrets",
  "sessions", "settings", "uses", "workspaces",
];

function compareRows(source, copy, query) {
  const left = source.prepare(query).iterate();
  const right = copy.prepare(query).iterate();
  try {
    for (;;) {
      const a = left.next(), b = right.next();
      ensure(a.done === b.done && isDeepStrictEqual(a.value, b.value),
        "recovery_state_mismatch");
      if (a.done) return;
    }
  } finally {
    left.return?.();
    right.return?.();
  }
}

// A signed event prefix alone cannot establish that unaudited state, such
// as newly registered projects, is in the archive. Compare one committed
// SQLite snapshot with the authenticated copy BEFORE revoking its sessions.
export function compareBroker(home, staged, log, progress) {
  ensure(progress && progress.throughEvent === progress.currentEvent,
    "checkpoint_log_behind");
  if (progress.retainedThroughEvent !== undefined)
    ensure(progress.retainedThroughEvent === progress.currentEvent,
      "retained_checkpoint_behind");

  const parent = fs.lstatSync(home);
  const file = path.join(home, "state.db");
  const stat = fs.lstatSync(file);
  ensure(parent.isDirectory() && parent.uid === process.getuid() && !(parent.mode & 0o077) &&
    stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && !(stat.mode & 0o077),
    "private_source_required");
  ensure(path.relative(fs.realpathSync(home), fs.realpathSync(log)).startsWith(".." + path.sep),
    "checkpoint_log_requires_separate_storage");

  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    ensure(db.prepare("PRAGMA user_version").get().user_version === 2, "expected_v2_store");
    const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all().map((row) => row.name);
    ensure(isDeepStrictEqual(names, tables), "unexpected_recovery_schema");
    compareRows(db, staged, "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name");
    for (const table of tables)
      compareRows(db, staged, "SELECT rowid AS _rowid, * FROM " + table + " ORDER BY rowid");
  } finally {
    db.close();
  }
}

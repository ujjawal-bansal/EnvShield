import fs from "node:fs";
import path from "node:path";
import { ensure, equal, mac, newFile, privateRead, tx } from "./common.mjs";

function sign(store, c) {
  return mac(
    store.logKey,
    JSON.stringify(["checkpoint-v1", c.store, c.event, c.signature]),
  );
}
export function writeCheckpoint(store, file) {
  ensure(typeof file === "string", "checkpoint_path_required");
  const resolved = path.join(
    fs.realpathSync(path.dirname(file)),
    path.basename(file),
  );
  ensure(
    path
      .relative(fs.realpathSync(store.home), resolved)
      .startsWith(".." + path.sep),
    "checkpoint_inside_store",
  );
  const c = signedCheckpoint(store);
  newFile(resolved, JSON.stringify(c) + "\n");
  return { event: c.event, file: resolved };
}
export function signedCheckpoint(store) {
  const c = tx(store.db, () => {
    store.checkpointLog?.sync(false);
    ensure(store.verifyAudit(), "audit_integrity_failed");
    const { uuid } = store.one("SELECT uuid FROM integrity WHERE id=1");
    const row = store.one(
      "SELECT id,signature FROM events ORDER BY id DESC LIMIT 1",
    );
    return {
      version: 1,
      store: uuid,
      event: row?.id ?? 0,
      signature: row?.signature ?? "",
    };
  });
  return { ...c, tag: sign(store, c) };
}
export function checkCheckpoint(store, file) {
  return verifyCheckpoint(store, JSON.parse(privateRead(file, 2048)));
}
export function verifyCheckpoint(store, c) {
  ensure(
    c?.version === 1 &&
      Number.isSafeInteger(c.event) &&
      c.event >= 0 &&
      equal(sign(store, c), c.tag),
    "invalid_checkpoint",
  );
  ensure(
    store.one("SELECT uuid FROM integrity WHERE id=1").uuid === c.store,
    "checkpoint_wrong_store",
  );
  const current =
    c.event === 0
      ? ""
      : store.one("SELECT signature FROM events WHERE id=?", c.event)
          ?.signature;
  ensure(equal(current, c.signature), "checkpoint_history_mismatch");
  return { verified: true, event: c.event };
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { ensure, newFile, privateRead, ref, token, tx } from "./common.mjs";
import { seal, subkey, unseal } from "./crypto.mjs";
import { loadKey } from "./custody.mjs";
import { CheckpointLog } from "./checkpoint-log.mjs";
import { checkCheckpoint } from "./checkpoint.mjs";
import { Store } from "./store.mjs";
import { compareBroker } from "./recovery-check.mjs";

// This format contains one authenticated SQLite image, without archive paths.
// Bound the image because the AEAD helpers operate on whole buffers.
const maxImage = 64 * 1024 * 1024;
const overhead = 12 + 16; // AES-GCM IV and tag
const context = "EnvShield broker state v1";

function withImageKey(master, action) {
  const key = subkey(master, "state-backup/1");
  try {
    return action(key);
  } finally {
    key.fill(0);
  }
}

function inspectImage(home, provider, {
  checkpoint, restoring = false, checkpointLog, retainedDir, compareHome,
}) {
  const file = path.join(home, "state.db");
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    ensure(
      db.prepare("PRAGMA user_version").get().user_version === 2,
      "expected_v2_store",
    );
    ensure(
      db.prepare("PRAGMA quick_check").get().quick_check === "ok",
      "invalid_state_image",
    );
  } finally {
    db.close();
  }

  // Store startup authenticates the key binding, audit tail and current policies.
  // Authenticate disabled records too, before the copy can be published.
  const store = new Store(home, provider);
  try {
    if (checkpoint) checkCheckpoint(store, checkpoint);
    const progress = checkpointLog === undefined ? null :
      new CheckpointLog(store, checkpointLog, retainedDir).inspect();
    let references = 0;
    for (const row of store.db
      .prepare("SELECT project,name,ciphertext FROM secrets")
      .iterate()) {
      unseal(store.key, ref(row.project, row.name), row.ciphertext).fill(0);
      references++;
    }
    const summary = {
      projects: store.one("SELECT count(*) AS n FROM projects").n,
      references,
      throughEvent: store.one("SELECT coalesce(max(id),0) AS n FROM events").n,
      checkpointVerified: Boolean(checkpoint || checkpointLog),
    };
    if (progress?.retainedThroughEvent !== undefined)
      summary.retainedThroughEvent = progress.retainedThroughEvent;
    if (compareHome !== undefined) compareBroker(compareHome, store.db, checkpointLog, progress);
    if (restoring) {
      tx(store.db, () => {
        store.run("UPDATE settings SET lockdown=1 WHERE id=1");
        store.run("UPDATE sessions SET revoked=1");
        // Registrations are host-specific. Never scan paths from a backup.
        store.run("DELETE FROM workspaces");
        store.event("store.restored", { schema: 2 });
      });
      ensure(store.locked() && store.verifyAudit() &&
        !store.one("SELECT 1 FROM sessions WHERE revoked IS NOT 1 LIMIT 1") &&
        !store.one("SELECT 1 FROM workspaces LIMIT 1"), "recovery_integrity_failed");
      const wal = store.one("PRAGMA wal_checkpoint(TRUNCATE)");
      ensure(
        !wal.busy && wal.log === wal.checkpointed,
        "recovery_checkpoint_failed",
      );
    }
    return summary;
  } finally {
    store.close();
  }
}

function publishArchive(file, data) {
  const pending = path.join(path.dirname(file), ".envshield-" + token() + ".tmp");
  newFile(pending, data);
  try {
    // Publish the complete, fsynced archive without overwriting another backup.
    fs.linkSync(pending, file);
  } finally {
    fs.unlinkSync(pending);
  }
}

export async function backupState(store, file, checkpoint) {
  ensure(file, "backup_path_required");
  const parent = fs.realpathSync(path.dirname(file));
  const dest = path.join(parent, path.basename(file));
  ensure(
    path.relative(fs.realpathSync(store.home), dest).startsWith(".." + path.sep),
    "backup_inside_store",
  );
  if (store.keyFile) {
    ensure(
      path.relative(path.dirname(store.keyFile), dest).startsWith(".." + path.sep),
      "backup_in_key_directory",
    );
  }
  const size =
    store.one("PRAGMA page_size").page_size *
    store.one("PRAGMA page_count").page_count;
  ensure(size <= maxImage, "state_too_large");
  const tmp = fs.mkdtempSync(path.join(store.home, ".backup-"));
  try {
    const image = path.join(tmp, "state.db");
    await backup(store.db, image);
    fs.chmodSync(image, 0o600);
    ensure(fs.statSync(image).size <= maxImage, "state_too_large");
    const provider = {
      keyFile: store.keyFile ?? undefined,
      keychain: store.keychain,
    };
    const summary = inspectImage(tmp, provider, {
      checkpoint,
      checkpointLog: store.checkpointLog?.file,
      retainedDir: store.checkpointLog?.retainedDir,
    });
    const data = privateRead(image, maxImage);
    try {
      publishArchive(
        dest,
        withImageKey(store.master, (key) => seal(key, context, data)),
      );
    } finally {
      data.fill(0);
    }
    return { ...summary, file: dest };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function restoreState(
  file,
  recoveryKey,
  { checkpoint, checkpointLog, retainedDir, destination, recoveryKeychain, compareHome } = {},
) {
  if (compareHome !== undefined)
    ensure(compareHome && checkpointLog && !destination && !checkpoint, "invalid_recovery_check");
  ensure(retainedDir === undefined || checkpointLog, "retention_requires_checkpoint_log");
  ensure(file && (recoveryKey || recoveryKeychain), "state_backup_and_recovery_key_required");
  ensure(
    recoveryKey === undefined || recoveryKeychain === undefined,
    "conflicting_recovery_keys",
  );
  const parent = destination
    ? fs.realpathSync(path.dirname(destination))
    : os.tmpdir();
  const tmp = fs.mkdtempSync(path.join(parent, ".envshield-recovery-"));
  try {
    const staged = path.join(tmp, "state.db");
    const provider = {
      keyFile: recoveryKey === undefined ? undefined : path.resolve(recoveryKey),
      keychain: recoveryKeychain,
    };
    const { bytes } = loadKey(tmp, provider.keyFile, provider.keychain);
    try {
      const encoded = privateRead(file, maxImage + overhead);
      const data = withImageKey(bytes, (key) => unseal(key, context, encoded));
      try {
        newFile(staged, data);
      } finally {
        data.fill(0);
      }
    } finally {
      bytes.fill(0);
    }

    // Verification rehearses the same transaction as an applied restore.
    const summary = inspectImage(tmp, provider, {
      checkpoint, restoring: true, checkpointLog, retainedDir, compareHome,
    });
    if (compareHome !== undefined) return {
      checkedAt: new Date().toISOString(),
      scope: retainedDir === undefined ? "local-only" : "separate-account",
      throughEvent: summary.throughEvent,
      retainedThroughEvent: summary.retainedThroughEvent ?? null,
      brokerDataMatched: true,
      rehearsalLocked: true,
      inheritedSessionsRevoked: true,
      workspacePathsCleared: true,
      restored: false,
    };
    if (!destination) return { ...summary, restored: false };
    const home = path.join(parent, path.basename(destination));
    fs.mkdirSync(home, { mode: 0o700 });
    try {
      fs.linkSync(staged, path.join(home, "state.db"));
    } catch (error) {
      // Only remove an empty directory exclusively created by this operation.
      try { fs.rmdirSync(home); } catch {}
      throw error;
    }
    return {
      ...summary,
      home,
      restored: true,
      locked: true,
      keyFileRequired: recoveryKeychain === undefined,
      keyProvider: recoveryKeychain === undefined ? "file" : "macos-keychain",
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

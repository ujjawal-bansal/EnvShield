import fs from "node:fs";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { Store } from "./store.mjs";
import { ensure, newFile, privateRead, ref, slug } from "./common.mjs";
import { unseal } from "./crypto.mjs";

async function copyDatabase(source, target, legacy = false) {
  const attrs = fs.lstatSync(source);
  ensure(
    attrs.isFile() && attrs.uid === process.getuid() && !(attrs.mode & 0o077),
    "private_file_required",
  );
  const db = new DatabaseSync(source, {
    readOnly: true,
    allowExtension: false,
  });
  try {
    if (legacy)
      ensure(
        db.prepare("PRAGMA user_version").get().user_version === 1,
        "expected_v1_store",
      );
    await backup(db, target);
    fs.chmodSync(target, 0o600);
  } finally {
    db.close();
  }
}

// The source handle is read-only. Only paths exclusively created by this call are cleaned up.
export async function upgradeCopy(source, dest) {
  process.umask(0o077);
  const src = fs.realpathSync(source);
  const root = path.join(
    fs.realpathSync(path.dirname(dest)),
    path.basename(dest),
  );
  const relative = path.relative(src, root);
  ensure(relative.startsWith(".." + path.sep), "destination_must_be_separate");
  const parent = fs.lstatSync(src);
  ensure(
    parent.isDirectory() &&
      parent.uid === process.getuid() &&
      !(parent.mode & 0o077),
    "private_directory_required",
  );
  const key = privateRead(path.join(src, "master.key"), 32);
  const keyDir = root + ".keys";
  let created = false,
    createdKeys = false,
    st;
  try {
    ensure(key.length === 32, "invalid_master_key");
    fs.mkdirSync(root, { mode: 0o700 });
    created = true;
    newFile(path.join(root, ".upgrading"), "upgrade");
    fs.mkdirSync(keyDir, { mode: 0o700 });
    createdKeys = true;
    newFile(path.join(keyDir, "master.key"), key);
    await copyDatabase(
      path.join(src, "state.db"),
      path.join(root, "state.db"),
      true,
    );
    st = new Store(root, { allowLegacy: true });
    for (const r of st.db
      .prepare("SELECT project,name,ciphertext FROM secrets")
      .iterate())
      unseal(st.key, ref(r.project, r.name), r.ciphertext).fill(0);
    const projects = st.all("SELECT id FROM projects");
    for (const { id } of projects) {
      ensure(slug(id), "invalid_project");
      const name = id + ".orders.db";
      if (fs.existsSync(path.join(src, name)))
        await copyDatabase(path.join(src, name), path.join(root, name));
    }
    st.close();
    st = null;
    fs.unlinkSync(path.join(root, ".upgrading"));
    return {
      home: root,
      keyFile: path.join(keyDir, "master.key"),
      schema: 2,
      projects: projects.length,
    };
  } catch (error) {
    st?.close();
    if (createdKeys) fs.rmSync(keyDir, { recursive: true, force: true });
    if (created) fs.rmSync(root, { recursive: true, force: true });
    throw error;
  } finally {
    key.fill(0);
  }
}

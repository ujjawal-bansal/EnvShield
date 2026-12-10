import fs from "node:fs";
import path from "node:path";
import { ensure, ownDir, privateRead, createKey } from "./common.mjs";

// New stores and copied upgrades keep key material outside the database tree.
export function loadKey(home, suppliedFile) {
  const root = fs.realpathSync(home);
  const existing = fs.existsSync(path.join(root, "state.db"));
  ensure(
    !fs.existsSync(path.join(root, "master.key")),
    "legacy_store_use_upgrade_copy",
  );
  const folder = root + ".keys";
  if (!suppliedFile && !existing) ownDir(folder);
  const file = suppliedFile ?? path.join(folder, "master.key");
  ensure(path.isAbsolute(file), "absolute_key_path_required");
  const dir = fs.realpathSync(path.dirname(file));
  const real = path.join(dir, path.basename(file));
  ensure(
    path.relative(root, real).startsWith(".." + path.sep),
    "key_inside_database_directory",
  );
  const st = fs.statSync(dir);
  ensure(
    st.uid === process.getuid() && !(st.mode & 0o077),
    "private_key_directory_required",
  );
  if (suppliedFile || existing)
    ensure(fs.existsSync(real), "missing_recovery_key");
  const bytes =
    !suppliedFile && !existing ? createKey(real) : privateRead(real, 32);
  ensure(bytes.length === 32, "invalid_master_key");
  ensure(fs.lstatSync(real).nlink === 1, "linked_key_file");
  return { bytes, file: real };
}

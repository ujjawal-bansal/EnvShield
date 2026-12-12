import fs from "node:fs";
import path from "node:path";
import { Fault, ensure, ownDir, privateRead, ensureKeyFile } from "./common.mjs";
import { readKeychain, enrollKeychain } from "./keychain.mjs";

function privateKeyPath(file) {
  ensure(path.isAbsolute(file), "absolute_key_path_required");
  const dir = fs.realpathSync(path.dirname(file));
  const st = fs.statSync(dir);
  ensure(
    st.uid === process.getuid() && !(st.mode & 0o077),
    "private_key_directory_required",
  );
  return path.join(dir, path.basename(file));
}

function readMasterFile(file) {
  ensure(fs.existsSync(file), "missing_recovery_key");
  ensure(fs.lstatSync(file).nlink === 1, "linked_key_file");
  const bytes = privateRead(file, 32);
  if (bytes.length !== 32) {
    bytes.fill(0);
    throw new Fault("invalid_master_key");
  }
  return bytes;
}

export function enrollMaster(alias, file) {
  ensure(file, "key_input_required");
  const bytes = readMasterFile(privateKeyPath(path.resolve(file)));
  try {
    enrollKeychain(alias, bytes);
    return { enrolled: true, keyProvider: "macos-keychain" };
  } finally {
    bytes.fill(0);
  }
}

export function recoveryMaster(file, alias) {
  ensure(file || alias !== undefined, "recovery_key_required");
  ensure(file === undefined || alias === undefined, "conflicting_recovery_keys");
  return alias === undefined ? readMasterFile(file) : readKeychain(alias);
}

// Existing stores never create a replacement key. Keychain lookup has no file fallback.
export function loadKey(home, suppliedFile, keychain) {
  const root = fs.realpathSync(home);
  const existing = fs.existsSync(path.join(root, "state.db"));
  ensure(
    !fs.existsSync(path.join(root, "master.key")),
    "legacy_store_use_upgrade_copy",
  );
  if (keychain !== undefined) {
    ensure(suppliedFile === undefined, "conflicting_key_providers");
    return { bytes: readKeychain(keychain), file: null };
  }
  const folder = root + ".keys";
  if (suppliedFile === undefined && !existing) ownDir(folder);
  const file = privateKeyPath(suppliedFile ?? path.join(folder, "master.key"));
  ensure(
    path.relative(root, file).startsWith(".." + path.sep),
    "key_inside_database_directory",
  );
  if (suppliedFile === undefined && !existing) ensureKeyFile(file);
  return { bytes: readMasterFile(file), file };
}

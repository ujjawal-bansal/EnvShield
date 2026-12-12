import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Fault, ensure, slug } from "./common.mjs";

const binding = fileURLToPath(new URL("../build/keychain.node", import.meta.url));
const load = createRequire(import.meta.url);
const codes = new Set([
  "keychain_item_exists",
  "keychain_item_missing",
  "keychain_access_denied",
  "keychain_unavailable",
  "invalid_master_key",
  "invalid_keychain_alias",
]);

function native() {
  ensure(process.platform === "darwin", "keychain_requires_macos");
  ensure(fs.existsSync(binding), "keychain_build_required");
  const dir = fs.lstatSync(path.dirname(binding));
  const file = fs.lstatSync(binding);
  ensure(
    dir.isDirectory() && file.isFile() && file.nlink === 1 &&
      [dir, file].every((s) => s.uid === process.getuid() && !(s.mode & 0o077)),
    "unsafe_keychain_module",
  );
  try {
    return load(binding);
  } catch {
    throw new Fault("keychain_module_unavailable");
  }
}

// Resolve only on an explicit request. The default file mode has no native dependency.
export const macKeychain = {
  read(alias) { return native().read(alias); },
  add(alias, bytes) { native().add(alias, bytes); },
};

function invoke(alias, operation) {
  ensure(slug(alias), "invalid_keychain_alias");
  try {
    return operation();
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(codes.has(error?.code) ? error.code : "keychain_unavailable");
  }
}

export function readKeychain(alias) {
  const bytes = invoke(alias, () => macKeychain.read(alias));
  if (!Buffer.isBuffer(bytes) || bytes.length !== 32) {
    if (Buffer.isBuffer(bytes)) bytes.fill(0);
    throw new Fault("invalid_master_key");
  }
  return bytes;
}

export function enrollKeychain(alias, bytes) {
  ensure(Buffer.isBuffer(bytes) && bytes.length === 32, "invalid_master_key");
  invoke(alias, () => macKeychain.add(alias, bytes));
}

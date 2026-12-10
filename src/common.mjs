import fs from "node:fs";
import {
  randomBytes,
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";

export class Fault extends Error {}
export function ensure(ok, code) {
  if (!ok) throw new Fault(code);
}
export const safeError = (e) =>
  e instanceof Fault ? e.message : "internal_error";
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const mac = (key, data) =>
  createHmac("sha256", key).update(data).digest("hex");
export const token = () => randomBytes(32).toString("base64url");
export function equal(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
  );
}
export const plain = (o) =>
  o !== null && typeof o === "object" && !Array.isArray(o);
export const keys = (o, allowed) =>
  plain(o) && Object.keys(o).every((k) => allowed.includes(k));
export const slug = (s) =>
  typeof s === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(s);
export const keyName = (s) =>
  typeof s === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(s);
export const ref = (p, k) => "envshield://" + p + "/" + k;
export function integer(n, min, max) {
  return Number.isSafeInteger(n) && n >= min && n <= max;
}
export function ownDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(dir);
  ensure(
    st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077),
    "private_directory_required",
  );
}
export function newFile(file, data) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } catch (e) {
    fs.unlinkSync(file);
    throw e;
  } finally {
    fs.closeSync(fd);
  }
}
export function privateRead(file, max = 4 * 1024 * 1024) {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const s = fs.fstatSync(fd);
    ensure(
      s.isFile() &&
        s.uid === process.getuid() &&
        !(s.mode & 0o077) &&
        s.size <= max,
      "private_file_required",
    );
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function readRegular(file, max = 512 * 1024) {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const s = fs.fstatSync(fd);
    ensure(s.isFile() && s.size <= max, "regular_file_required");
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
export function createKey(file) {
  if (!fs.existsSync(file)) {
    // Publish a fully written key atomically so simultaneous first starts agree.
    const pending = file + "." + token() + ".tmp";
    newFile(pending, randomBytes(32));
    try {
      fs.linkSync(pending, file);
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    } finally {
      fs.unlinkSync(pending);
    }
  }
  const k = privateRead(file, 32);
  ensure(k.length === 32, "invalid_master_key");
  return k;
}
export function tx(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

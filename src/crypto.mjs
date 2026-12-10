import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  hkdfSync,
} from "node:crypto";
import { Fault } from "./common.mjs";
export const subkey = (master, use) =>
  Buffer.from(
    hkdfSync("sha256", master, Buffer.alloc(0), "EnvShield v1 " + use, 32),
  );
export function seal(key, aad, plaintext) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}
export function unseal(key, aad, bytes) {
  try {
    const b = Buffer.from(bytes),
      dec = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), {
        authTagLength: 16,
      });
    dec.setAAD(Buffer.from(aad));
    dec.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([dec.update(b.subarray(28)), dec.final()]);
  } catch {
    throw new Fault("vault_authentication_failed");
  }
}

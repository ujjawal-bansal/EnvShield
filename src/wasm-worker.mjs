import fs from "node:fs";
import { checkGuest } from "./wasm.mjs";
try {
  const mod = checkGuest(fs.readFileSync(0));
  const guest = new WebAssembly.Instance(mod, {});
  const n = guest.exports.step(
    Number(process.argv[2]),
    Number(process.argv[3]),
  );
  if (!Number.isInteger(n)) throw Error();
  process.stdout.write(String(n));
} catch {
  process.exitCode = 1;
}

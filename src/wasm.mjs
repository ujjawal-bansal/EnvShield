import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { readRegular, ensure, Fault } from "./common.mjs";
import { dispatch } from "./broker.mjs";

// This ABI accepts numeric compute modules with no imports, memory, tables or start function.
export function checkGuest(bytes) {
  ensure(bytes.length <= 32768 && WebAssembly.validate(bytes), "invalid_guest");
  let i = 8;
  while (i < bytes.length) {
    const section = bytes[i++];
    ensure([0, 1, 3, 7, 10].includes(section), "unsupported_guest_capability");
    let size = 0,
      shift = 0,
      b;
    do {
      b = bytes[i++];
      size += (b & 127) * 2 ** shift;
      shift += 7;
    } while (b & 128);
    i += size;
  }
  const mod = new WebAssembly.Module(bytes);
  ensure(
    WebAssembly.Module.imports(mod).length === 0 &&
      WebAssembly.Module.exports(mod).some(
        (e) => e.kind === "function" && e.name === "step",
      ),
    "invalid_guest_abi",
  );
  return mod;
}
function step(bytes, index, status) {
  return new Promise((resolve, reject) => {
    const p = execFile(
      process.execPath,
      [
        fileURLToPath(new URL("./wasm-worker.mjs", import.meta.url)),
        String(index),
        String(status),
      ],
      { env: {}, timeout: 1200, killSignal: "SIGKILL", maxBuffer: 1024 },
      (err, out) => {
        if (err || !/^-?\d+$/.test(out))
          return reject(new Fault("guest_failed_or_timed_out"));
        resolve(Number(out));
      },
    );
    p.stdin.on("error", () => {});
    p.stdin.end(bytes);
  });
}
export async function runGuest(store, bearer, file) {
  const bytes = readRegular(file, 32768),
    results = [];
  store.session(bearer);
  let prior = 0;
  for (let index = 0; index < 12; index++) {
    const code = await step(bytes, index, prior);
    if (code === 0) return results;
    let call;
    if (code >= 101 && code <= 103)
      call = { tool: "payment_status", args: { id: code - 100 } };
    if (code >= 201 && code <= 205)
      call = { tool: "list_orders", args: { limit: code - 200 } };
    ensure(call, "guest_operation_denied");
    const result = await dispatch(store, bearer, call);
    prior = result.orders
      ? result.orders.length
      : ["paid", "pending", "declined"].indexOf(result.status) + 1;
    results.push({ operation: call.tool, result });
  }
  throw new Fault("guest_step_limit");
}

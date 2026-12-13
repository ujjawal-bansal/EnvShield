import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensure, Fault, integer, keys } from "./common.mjs";

// Only pass data fields to the driver. Never treat an imported DSN as driver options.
export function queueCredentials(value) {
  const match = /^mysql:\/\/([a-zA-Z0-9_]{1,32}):([^\s/?:#@]+)@localhost\/([a-zA-Z0-9_]{1,64})$/.exec(value);
  ensure(match && !/^root$/i.test(match[1]), "invalid_mysql_binding");
  let password;
  try { password = decodeURIComponent(match[2]); }
  catch { throw new Fault("invalid_mysql_binding"); }
  ensure(!/[\0\r\n]/.test(password) && password.length <= 512, "invalid_mysql_binding");
  return { user: match[1], password, database: match[3] };
}

export function queueResult(row) {
  ensure(keys(row, ["waitingCount", "averageWaitMinutes"]) &&
    integer(row.waitingCount, 0, 10_000_000) &&
    integer(row.averageWaitMinutes, 0, 5_256_000) &&
    (row.waitingCount > 0 || row.averageWaitMinutes === 0), "invalid_queue_summary");
  return { waitingCount: row.waitingCount, averageWaitMinutes: row.averageWaitMinutes };
}

export async function queueSummary(value, socket = process.env.ENVSHIELD_MYSQL_SOCKET) {
  queueCredentials(value.toString());
  ensure(socket && path.isAbsolute(socket), "mysql_socket_required");
  const parent = fs.lstatSync(path.dirname(socket), { throwIfNoEntry: false });
  ensure(parent?.isDirectory() && !(parent.mode & 0o022) &&
    fs.lstatSync(socket, { throwIfNoEntry: false })?.isSocket(), "mysql_socket_unavailable");
  return new Promise((resolve, reject) => {
    const worker = fileURLToPath(new URL("./mysql-worker.mjs", import.meta.url));
    const child = execFile(process.execPath, [worker, socket], {
      env: {}, cwd: path.dirname(worker), timeout: 4000, killSignal: "SIGKILL", maxBuffer: 2048,
    }, (err, stdout) => {
      if (err) return reject(new Fault(err.code === 12 ? "mysql_driver_required" : "mysql_unavailable"));
      try { resolve(queueResult(JSON.parse(stdout))); }
      catch { reject(new Fault("invalid_queue_summary")); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(value);
  });
}

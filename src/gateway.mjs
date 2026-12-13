import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, constants } from "node:sqlite";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import http from "node:http";
import https from "node:https";
import { Resolver } from "node:dns/promises";
import { BlockList, isIPv4 } from "node:net";
import { ensure, Fault, integer } from "./common.mjs";
import { OPS, razorpayStates, validateArgs } from "./policy.mjs";
import { queueSummary } from "./mysql.mjs";

export function ordersFile(store, project) {
  return path.join(store.home, project + ".orders.db");
}
export function seedOrders(store, project) {
  const file = ordersFile(store, project);
  const db = new DatabaseSync(file);
  try {
    db.exec(
      "BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,status TEXT NOT NULL); INSERT OR IGNORE INTO orders VALUES(1,'paid'),(2,'pending'),(3,'declined'); COMMIT;",
    );
  } finally {
    db.close();
  }
}
const states = ["paid", "pending", "declined"];
export function projectResponse(op, data, id) {
  if (op === "razorpay.status") {
    ensure(data?.entity === "payment" && typeof id === "string" && data.id === id &&
      razorpayStates.includes(data.status), "upstream_schema");
    return { status: data.status };
  }
  if (op === "github.identity") {
    ensure(
      ["User", "Organization", "Bot"].includes(data?.type),
      "upstream_schema",
    );
    return { accountType: data.type };
  }
  if (op === "github.rate_limit") {
    const core = data?.resources?.core;
    ensure(
      integer(core?.limit, 1, 1_000_000) &&
        integer(core.remaining, 0, core.limit) &&
        integer(core.reset, 1, 9_999_999_999),
      "upstream_schema",
    );
    return { limit: core.limit, remaining: core.remaining, resetAt: core.reset };
  }
  ensure(states.includes(data?.status), "upstream_schema");
  return { status: data.status };
}
export function readOrders(file, limit) {
  const db = new DatabaseSync(file, {
    readOnly: true,
    allowExtension: false,
    timeout: 300,
  });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    db.setAuthorizer((kind, table, column) => {
      if (kind === constants.SQLITE_SELECT) return constants.SQLITE_OK;
      if (
        kind === constants.SQLITE_READ &&
        table === "orders" &&
        ["id", "status"].includes(column)
      )
        return constants.SQLITE_OK;
      return constants.SQLITE_DENY;
    });
    const rows = db
      .prepare("SELECT id,status FROM orders ORDER BY id LIMIT ?")
      .all(limit);
    ensure(
      rows.every(
        (r) =>
          Number.isSafeInteger(r.id) &&
          r.id >= 1 &&
          r.id <= 3 &&
          states.includes(r.status),
      ),
      "upstream_schema",
    );
    return { orders: rows.map(({ id, status }) => ({ id, status })) };
  } finally {
    db.close();
  }
}
async function queryWorker(file, limit) {
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./query-worker.mjs", import.meta.url)),
      file,
      String(limit),
    ],
    { stdio: ["ignore", "pipe", "ignore"], env: {} },
  );
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    child.stdout.on("data", (b) => {
      out += b;
      if (out.length > 2048) child.kill("SIGKILL");
    });
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Fault("database_unavailable"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      try {
        ensure(code === 0, "database_unavailable");
        resolve(JSON.parse(out));
      } catch {
        reject(new Fault("database_unavailable"));
      }
    });
  });
}
export function receive(req, max = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => req.destroy(new Error()), 5000);
    const finish = (fn, v) => {
      clearTimeout(timer);
      fn(v);
    };
    req.once("error", () => finish(reject, new Fault("upstream_unavailable")));
    req.once("response", (res) => {
      if (res.statusCode !== 200) {
        res.destroy();
        return finish(
          reject,
          new Fault(
            res.statusCode >= 300 && res.statusCode < 400
              ? "redirect_blocked"
              : "upstream_denied",
          ),
        );
      }
      const chunks = [];
      let total = 0;
      res.on("error", () => finish(reject, new Fault("upstream_unavailable")));
      res.on("data", (b) => {
        total += b.length;
        if (total > max) {
          res.destroy();
          return finish(reject, new Fault("upstream_size"));
        }
        chunks.push(b);
      });
      res.on("end", () => {
        try {
          finish(resolve, JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          finish(reject, new Fault("upstream_schema"));
        }
      });
    });
    req.end();
  });
}
const blocked = new BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
])
  blocked.addSubnet(ip, bits, "ipv4");
export const publicV4 = (ip) =>
  typeof ip === "string" && isIPv4(ip) && !blocked.check(ip, "ipv4");
async function resolveProvider(host) {
  const resolver = new Resolver({ timeout: 1500, tries: 2 });
  const timer = setTimeout(() => resolver.cancel(), 3000);
  try {
    return await resolver.resolve4(host);
  } catch {
    throw new Fault("upstream_dns_unavailable");
  } finally {
    clearTimeout(timer);
  }
}

// Resolver and transport injection are available to trusted program code only.
async function providerGet(
  op, authorization, id,
  { resolve = resolveProvider, request = https.request } = {},
) {
  const razorpay = op === "razorpay.status";
  const host = razorpay ? "api.razorpay.com" : "api.github.com";
  const addresses = await resolve(host);
  ensure(
    addresses.length > 0 && addresses.every(publicV4),
    "destination_denied",
  );
  const req = request({
    hostname: addresses[0],
    port: 443,
    method: "GET",
    path: razorpay ? OPS[op].endpoint.replace(":id", id) : OPS[op].endpoint,
    servername: host,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    agent: false,
    headers: {
      authorization,
      connection: "close",
      host,
      "user-agent": "EnvShield-local",
      accept: razorpay ? "application/json" : "application/vnd.github+json",
    },
  });
  return projectResponse(op, await receive(req), id);
}
export function githubIdentity(value, options) {
  return providerGet("github.identity", "Bearer " + value.toString(), undefined, options);
}
export function githubRateLimit(value, options) {
  return providerGet("github.rate_limit", "Bearer " + value.toString(), undefined, options);
}
export async function razorpayStatus(key, secret, id, options) {
  ensure(validateArgs("razorpay.status", { id }), "invalid_arguments");
  ensure(/^rzp_(test|live)_[A-Za-z0-9]{8,64}$/.test(key.toString()) &&
    secret.length > 0 && secret.length <= 256, "invalid_razorpay_binding");
  const auth = Buffer.concat([key, Buffer.from(":"), secret]);
  try {
    return await providerGet("razorpay.status", "Basic " + auth.toString("base64"), id, options);
  } finally {
    auth.fill(0);
  }
}
export async function execute(store, s, op, args) {
  if (op === "orders.list")
    return queryWorker(ordersFile(store, s.project), args.limit);
  ensure(OPS[op]?.key, "unknown_operation");
  const { value, verifier } = store.secret(s.project, OPS[op].key);
  try {
    if (op === "github.identity") return await githubIdentity(value);
    if (op === "github.rate_limit") return await githubRateLimit(value);
    if (op === "mysql.queue_summary") return await queueSummary(value);
    if (op === "razorpay.status") {
      const key = store.secret(s.project, "RAZORPAY_KEY_ID").value;
      try { return await razorpayStatus(key, value, args.id); }
      finally { key.fill(0); }
    }
    const headers = {
      authorization: "Bearer " + value.toString(),
      connection: "close",
      "user-agent": "EnvShield-local",
    };
    ensure(op === "payments.status" && verifier, "destination_denied");
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL("./mock.mjs", import.meta.url))],
      {
        stdio: ["ignore", "ignore", "ignore", "pipe"],
        env: { ES_MOCK_VERIFIER: verifier },
      },
    );
    child.on("error", () => {});
    const agent = new http.Agent();
    agent.createConnection = () => child.stdio[3];
    try {
      return projectResponse(
        op,
        await receive(
          http.request({
            hostname: "payments.invalid",
            method: "GET",
            path: "/v1/payments/" + args.id,
            headers,
            agent,
          }),
        ),
      );
    } finally {
      agent.destroy();
      child.kill();
    }
  } finally {
    value.fill(0);
  }
}

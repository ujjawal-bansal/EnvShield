import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { appleStatusReader } from "./apple-check.mjs";
import {
  ensure,
  Fault,
  equal,
  safeError,
  token,
  newFile,
  ownDir,
  keys,
  ref,
  tx,
} from "./common.mjs";
import { dispatch } from "./broker.mjs";
import { snapshot } from "./overview.mjs";
import { validate, shadow, manifest, suggestedOperations } from "./policy.mjs";
import { verify } from "./verify.mjs";
const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
export function loadReport(store) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(store.home, "verification.json"), "utf8"),
    );
  } catch {
    return null;
  }
}
export function saveReport(store, r) {
  const dest = path.join(store.home, "verification.json"),
    tmp = dest + "." + randomUUID();
  newFile(tmp, JSON.stringify(r, null, 2));
  fs.renameSync(tmp, dest);
}
export function writeGrant(store, project, agent, opts = {}, file) {
  const s = store.grant(project, agent, opts),
    dir = path.join(store.home, "grants");
  ownDir(dir);
  const target = file ?? path.join(dir, s.id + ".session");
  try {
    newFile(target, JSON.stringify({ bearer: s.bearer }));
  } catch (e) {
    store.revoke(s.id);
    throw e;
  }
  return { session: s.id, expires: s.expires, file: target };
}
export function infer(store, p) {
  const refs = store
      .refs(p)
      .filter((r) => r.enabled)
      .map((r) => r.reference),
    ops = [];
  if (refs.includes(ref(p, "MOCK_API_KEY"))) ops.push("payments.status");
  if (fs.existsSync(path.join(store.home, p + ".orders.db")))
    ops.push("orders.list");
  ops.push(...suggestedOperations(key => refs.includes(ref(p, key))));
  return manifest(p, refs, ops);
}
async function body(req) {
  ensure(
    req.headers["content-type"]?.split(";")[0] === "application/json",
    "json_required",
  );
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    ensure(size <= 32768, "body_too_large");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new Fault("invalid_json");
  }
}
export function makeServer(store, { port, ticket }) {
  const appleStatus = appleStatusReader();
  let verifying = false,
    agentRequests = 0;
  const server = http.createServer(
    {
      requestTimeout: 10000,
      headersTimeout: 5000,
      maxHeaderSize: 8192,
      connectionsCheckingInterval: 1000,
      keepAliveTimeout: 2000,
    },
    async (req, res) => {
      const send = (code, data) => {
        res.writeHead(code, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      res.setHeader("cache-control", "no-store");
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("referrer-policy", "no-referrer");
      res.setHeader(
        "content-security-policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
      res.setHeader("x-frame-options", "DENY");
      try {
        const boundPort = port || server.address()?.port;
        ensure(req.headers.host === "127.0.0.1:" + boundPort, "invalid_host");
        ensure(
          !req.headers.origin ||
            req.headers.origin === "http://127.0.0.1:" + boundPort,
          "invalid_origin",
        );
        const url = new URL(req.url, "http://127.0.0.1");
        if (req.method === "GET" && assets.has(url.pathname)) {
          const [file, mime] = assets.get(url.pathname);
          res.writeHead(200, { "content-type": mime + "; charset=utf-8" });
          return res.end(
            fs.readFileSync(new URL("../web/" + file, import.meta.url)),
          );
        }
        const auth = req.headers.authorization ?? "";
        if (req.method === "POST" && url.pathname === "/api/agent") {
          ensure(auth.startsWith("Bearer "), "invalid_session");
          ensure(/^Bearer [A-Za-z0-9_-]{43}$/.test(auth), "invalid_session");
          if (agentRequests >= 16) {
            res.setHeader("connection", "close");
            res.setHeader("retry-after", "1");
            return send(429, { error: "agent_capacity" });
          }
          agentRequests++;
          try {
            const data = await body(req);
            return send(200, await dispatch(store, auth.slice(7), data));
          } finally {
            agentRequests--;
          }
        }
        ensure(equal(auth, "Bearer " + ticket), "admin_login_required");
        if (req.method === "GET" && url.pathname === "/api/state") {
          const state = snapshot(store, url.searchParams.get("project"), loadReport(store));
          return send(200, { ...state, appleCheck: appleStatus() });
        }
        ensure(
          req.method === "POST" && url.pathname === "/api/admin",
          "unknown_route",
        );
        const a = await body(req);
        ensure(
          keys(a, [
            "action",
            "project",
            "policy",
            "expected",
            "session",
            "name",
            "agent",
            "ops",
            "minutes",
            "cap",
          ]),
          "invalid_action",
        );
        let result = { ok: true };
        if (a.action === "lockdown" || a.action === "resume")
          store.lock(a.action === "lockdown");
        else if (a.action === "revoke") store.revoke(a.session);
        else if (a.action === "disable" || a.action === "enable")
          store.changeRef(a.project, a.name, a.action);
        else if (a.action === "grant")
          result = writeGrant(store, a.project, a.agent, {
            ops: a.ops,
            minutes: a.minutes,
            cap: a.cap,
          });
        else if (a.action === "compile") result = infer(store, a.project);
        else if (a.action === "shadow")
          result = shadow(
            store.project(a.project).policy,
            a.policy,
            store.audit(500).filter((e) => e.project === a.project),
          );
        else if (a.action === "approve") {
          validate(a.policy);
          ensure(a.project === a.policy.project, "wrong_project");
          result = { revision: store.approve(a.policy, a.expected) };
        } else if (a.action === "verify") {
          ensure(!verifying, "verification_in_progress");
          verifying = true;
          try {
            result = await verify();
            saveReport(store, result);
          } finally {
            verifying = false;
          }
        } else throw new Fault("unknown_action");
        send(200, result);
      } catch (e) {
        if (!res.headersSent) send(403, { error: safeError(e) });
        else res.end();
      }
    },
  );
  server.maxConnections = 64;
  server.maxRequestsPerSocket = 100;
  return server;
}
export async function listen(store, port) {
  const ticket = token(),
    file = path.join(store.home, "dashboard-" + randomUUID() + ".ticket");
  const server = makeServer(store, { port, ticket });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ok);
  });
  try {
    newFile(file, ticket);
  } catch (e) {
    server.close();
    throw e;
  }
  console.log(
    "Dashboard  http://127.0.0.1:" +
      server.address().port +
      "\nChoose this private ticket file to sign in\n" +
      file,
  );
  const stop = () => server.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await new Promise((ok) => server.once("close", ok));
  fs.rmSync(file, { force: true });
}

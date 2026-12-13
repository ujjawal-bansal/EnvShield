import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { serveMCP } from "../src/mcp.mjs";
import { dispatch, toolsList } from "../src/broker.mjs";
import { Store } from "../src/store.mjs";

const helpers = [
  "session_status",
  "list_references",
  "check_reference",
  "check_permission",
];
const list = { method: "tools/list" };

async function exchange(call, ...requests) {
  const messages = [
    { method: "initialize", id: 0, params: { protocolVersion: "2025-11-25" } },
    { method: "notifications/initialized" },
    ...requests.map((request, index) => ({ id: index + 1, ...request })),
  ];
  return (await wire(call, ...messages)).slice(1);
}

async function wire(call, ...messages) {
  const lines = messages.map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const replies = [];
  await serveMCP(
    Readable.from(lines),
    new Writable({
      write(chunk, encoding, done) {
        replies.push(JSON.parse(chunk));
        done();
      },
    }),
    call,
  );
  return replies;
}

test("MCP lists the narrowed grant and still checks direct calls at the broker", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "es-mcp-"));
  const store = new Store(path.join(dir, "state"));
  t.after(() => {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  store.demoProject();
  const grant = store.grant("demo", "developer-agent", {
    ops: ["orders.list"],
    cap: 1,
  });
  const [visible, denied, refreshed] = await exchange(async (request) => {
    try {
      return await dispatch(store, grant.bearer, request);
    } finally {
      if (request.tool === "payment_status") store.revoke(grant.id);
    }
  }, list, {
    method: "tools/call",
    params: { name: "payment_status", arguments: { id: 1 } },
  }, list);
  assert.deepEqual(visible.result.tools.map((tool) => tool.name), [...helpers, "list_orders"]);
  assert.equal(denied.result.isError, true);
  assert.equal(denied.result.content[0].text, "policy_denied");
  assert.equal(refreshed.error.code, -32001);
  assert.equal(refreshed.result, undefined);
  assert.equal(store.one("SELECT COUNT(*) AS count FROM uses").count, 0);
  assert.equal(store.verifyAudit(), true);
});

test("GitHub identity and quota tools are discovered independently", async () => {
  for (const [operation, name] of [
    ["github.identity", "github_identity"],
    ["github.rate_limit", "github_rate_limit"],
  ]) {
    const [response] = await exchange((request) => {
      assert.deepEqual(request, { tool: "session_status", args: {} });
      return { operations: [operation] };
    }, list);
    assert.deepEqual(response.result.tools.map((tool) => tool.name), [...helpers, name]);
  }
});

test("unavailable or malformed scopes never fall back to the full catalog", async () => {
  for (const scope of [null, {}, [], ["orders.list", "unknown"], [["orders.list"]], undefined]) {
    const [response, ping] = await exchange(() => {
      if (scope === undefined) throw Error("fixture details");
      return { operations: scope };
    }, list, { method: "ping" });
    assert.deepEqual(response.error, { code: -32001, message: "Session tools unavailable" });
    assert.equal(response.result, undefined);
    assert.deepEqual(ping.result, {});
  }
});

const modernMeta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};
const modernRequest = (id, method, params = {}) => ({
  id, method, params: { _meta: modernMeta, ...params },
});

test("modern discovery is stateless and each tool listing checks the live grant", async () => {
  let calls = 0;
  const [discovery, first, second, missing, ping] = await wire(() => {
    if (++calls > 1) throw Error("revoked");
    return { operations: ["payments.status"] };
  },
    modernRequest("d", "server/discover"),
    modernRequest("l", "tools/list"),
    modernRequest("r", "tools/list"),
    { id: 4, method: "tools/list" },
    modernRequest(5, "ping"),
  );
  assert.equal(discovery.id, "d");
  assert.equal(discovery.result.resultType, "complete");
  assert.equal(discovery.result._meta["io.modelcontextprotocol/serverInfo"].name, "envshield");
  assert(discovery.result.supportedVersions.includes("2026-07-28"));
  assert.equal(first.result.ttlMs, 0);
  assert.equal(first.result.cacheScope, "private");
  assert.deepEqual(first.result.tools.map((tool) => tool.name), [...helpers, "payment_status"]);
  assert(!JSON.stringify(first.result).includes("github"));
  assert.equal(second.error.code, -32001);
  assert.equal(missing.error.code, -32602);
  assert.equal(ping.error.code, -32601);
  assert.equal(calls, 2);
});

test("missing and unsupported metadata never dispatch or downgrade to the legacy handshake", async () => {
  let calls = 0;
  const bad = (_meta) => ({ ...list, params: { _meta } });
  const [missing, caps, version, name, args, invalidId] = await exchange(() => { calls++; },
    bad({ "io.modelcontextprotocol/protocolVersion": "2026-07-28" }),
    bad({ ...modernMeta, "io.modelcontextprotocol/clientCapabilities": [] }),
    bad({ ...modernMeta, "io.modelcontextprotocol/protocolVersion": "2099-01-01" }),
    modernRequest(4, "tools/call", { name: "unknown" }),
    modernRequest(5, "tools/call", { name: "list_orders", arguments: null }),
    modernRequest(1.1, "tools/list"),
  );
  for (const reply of [missing, caps, name, args]) assert.equal(reply.error.code, -32602);
  assert.equal(version.error.code, -32022);
  assert.equal(version.error.data.requested, "2099-01-01");
  assert(version.error.data.supported.includes("2026-07-28"));
  assert.equal(invalidId.error.code, -32600);
  assert.equal(calls, 0);
});

test("modern calls need no discovery and leave an older initialized connection unchanged", async () => {
  const call = { name: "payment_status", arguments: { id: 1 } };
  const payment = { status: "paid" };
  const [first, handshake, beforeReady, next, legacy] = await wire((request) => {
    assert.deepEqual(request, { tool: call.name, args: call.arguments });
    return payment;
  },
    modernRequest(1, "tools/call", call),
    { id: 2, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { id: 3, method: "tools/list" },
    { method: "notifications/initialized" },
    modernRequest(4, "tools/call", call),
    { id: 5, method: "tools/call", params: call },
  );
  for (const reply of [first, next]) {
    assert.equal(reply.result.resultType, "complete");
    assert.deepEqual(reply.result.structuredContent, payment);
    assert.deepEqual(JSON.parse(reply.result.content[0].text), payment);
  }
  assert.equal(handshake.result.protocolVersion, "2024-11-05");
  assert.equal(beforeReady.error.code, -32002);
  assert.deepEqual(legacy.result, { content: [{ type: "text", text: JSON.stringify(payment) }] });
});

test("all tools publish closed results and discard unexpected nested output", async () => {
  const operations = ["payments.status", "orders.list", "github.identity", "github.rate_limit",
    "razorpay.status", "mysql.queue_summary"];
  const [catalog, identity, quota, extra, wrongType] = await exchange((request) => {
    switch (request.tool) {
      case "session_status": return { operations };
      case "github_identity": return { accountType: "User" };
      case "github_rate_limit": return { limit: 60, remaining: 59, resetAt: 2000000000 };
      case "list_orders": return { orders: [{ id: 1, status: "paid", extra: "fixture-private" }] };
      case "payment_status": return { status: "fixture-private" };
    }
  }, list, ...["github_identity", "github_rate_limit", "list_orders", "payment_status"].map(
    (name) => ({ method: "tools/call", params: { name } }),
  ));
  assert.equal(catalog.result.tools.length, toolsList.length);
  for (const tool of catalog.result.tools) assert.equal(tool.outputSchema.additionalProperties, false);
  assert.equal(identity.result.structuredContent.accountType, "User");
  assert.equal(quota.result.structuredContent.remaining, 59);
  for (const reply of [extra, wrongType]) {
    assert.equal(reply.result.isError, true);
    assert.equal(reply.result.content[0].text, "invalid_tool_result");
    assert(!JSON.stringify(reply).includes("fixture-private"));
    assert.equal(reply.result.structuredContent, undefined);
  }
});

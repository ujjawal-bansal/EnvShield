import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { serveMCP } from "../src/mcp.mjs";
import { dispatch } from "../src/broker.mjs";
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
  return replies.slice(1);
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

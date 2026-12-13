// Run the on-device model against a disposable synthetic broker. The Swift
// process speaks MCP over pipes. The capability stays in this Node process.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { agentCall } from "../src/client.mjs";
import { ensure, Fault, safeError, token } from "../src/common.mjs";
import { seedOrders } from "../src/gateway.mjs";
import { serveMCP } from "../src/mcp.mjs";
import { makeServer } from "../src/server.mjs";
import { Store } from "../src/store.mjs";
import { appleBuild, saveAppleCheck } from "../src/apple-check.mjs";

const testBridge = process.argv[2] === "--test-bridge";
const record = process.argv[2] === "--record";
const clientErrors = new Map([
  [2, "on_device_model_unavailable"],
  [3, "apple_mcp_exchange_failed"],
  [5, "apple_intelligence_disabled"],
  [6, "device_not_eligible"],
  [7, "on_device_model_not_ready"],
  [8, "apple_tool_call_failed"],
  [9, "apple_model_manager_1008"],
]);

async function runClient(binary, call) {
  const child = spawn(binary, testBridge ? ["--test-bridge"] : [], {
    cwd: path.dirname(binary),
    env: {},
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 90000,
    killSignal: "SIGKILL",
  });
  // The client can exit before the bridge finishes writing a reply.
  child.stdin.on("error", () => child.stdout.destroy());
  const closed = once(child, "close");
  try {
    const [[code, signal]] = await Promise.all([
      closed,
      serveMCP(child.stdout, child.stdin, call),
    ]);
    ensure(!signal, "apple_client_interrupted");
    ensure(code === 0, clientErrors.get(code) ?? "on_device_generation_failed");
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }
}

async function runDemo(root, binary) {
  const store = new Store(path.join(root, "state"));
  const server = makeServer(store, { port: 0, ticket: token() });
  try {
    store.demoProject();
    seedOrders(store, "demo");
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = server.address().port;
    const grant = store.grant("demo", "developer-agent", {
      ops: ["payments.status", "orders.list"],
      minutes: 2,
      cap: 2,
    });
    const call = (request) => agentCall(port, grant.bearer, request);
    const calls = [];
    try {
      await runClient(binary, async (request) => {
        try {
          const reply = await call(request);
          if (request.tool !== "session_status") calls.push({ ...request, reply });
          else if (!calls.length) console.log("Session scope received from the broker.");
          return reply;
        } catch (error) {
          console.error("Synthetic broker request failed", safeError(error));
          throw error;
        }
      });
      const status = await call({ tool: "session_status", args: {} });
      ensure(status.remaining.session === 0, "incomplete_model_task");
    } finally {
      store.revoke(grant.id);
    }
    await call({ tool: "session_status", args: {} }).then(
      () => { throw new Fault("revocation_not_enforced"); },
      (error) => ensure(safeError(error) === "session_revoked", "revocation_check_failed"),
    );
    const expected = [
      {
        tool: "list_orders",
        args: { limit: 2 },
        reply: { orders: [{ id: 1, status: "paid" }, { id: 2, status: "pending" }] },
      },
      { tool: "payment_status", args: { id: 1 }, reply: { status: "paid" } },
    ];
    calls.sort((a, b) => a.tool.localeCompare(b.tool));
    ensure(isDeepStrictEqual(calls, expected), "unexpected_model_lookups");
    ensure(store.verifyAudit(), "audit_integrity_failed");
    const events = store.audit().filter((event) => event.session === grant.id);
    ensure(
      events.filter((event) => event.kind === "operation.completed").length === 2 &&
        !events.some((event) => event.kind === "operation.blocked") &&
        events.some((event) => event.kind === "quota.reached") &&
        events.some((event) => event.kind === "session.revoked"),
      "unexpected_session_history",
    );
    console.log(
      testBridge
        ? "Swift MCP bridge verified with fixed inputs. No model was invoked."
        : "Verified Apple on-device tool calls with synthetic data.",
    );
    for (const { tool, args, reply } of calls) console.log(tool, args, reply);
    console.log("Both requests used. Session revoked and audit verified.");
  } finally {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    store.close();
  }
}

async function main() {
  ensure(process.argv.length === (testBridge || record ? 3 : 2), "unexpected_arguments");
  ensure(process.platform === "darwin", "macos_required");
  ensure(process.arch === "arm64" || testBridge, "apple_silicon_required");
  ensure(Number(os.release().split(".")[0]) >= 25, "macos_26_or_later_required");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-apple-"));
  try {
    const client = path.join(root, "client");
    fs.mkdirSync(client, { mode: 0o700 });
    const binary = path.join(client, "apple-demo");
    const source = fileURLToPath(new URL("../examples/AppleDemo.swift", import.meta.url));
    console.log("Compiling the optional Swift client…");
    try {
      const arch = process.arch === "arm64" ? "arm64" : "x86_64";
      execFileSync(
        "/usr/bin/xcrun",
        [
          "swiftc",
          "-parse-as-library",
          "-target",
          arch + "-apple-macosx26.0",
          "-module-cache-path",
          path.join(root, "modules"),
          source,
          "-o",
          binary,
        ],
        { timeout: 300000 },
      );
    } catch {
      throw new Fault("swift_build_failed");
    }
    console.log(
      testBridge
        ? "Testing the Swift MCP client with fixed inputs…"
        : "Asking the Mac model to check payment 1 and list the first two orders…",
    );
    await runDemo(root, binary);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function run() {
  if (!record) return main();
  ensure(process.argv.length === 3 && process.platform === "darwin", "expected_mac_live_run");
  const build = appleBuild();
  saveAppleCheck(build, "running");
  try {
    await main();
    ensure(build === appleBuild(), "source_changed_during_check");
    saveAppleCheck(build, "passed");
  } catch (err) {
    saveAppleCheck(build, "failed", safeError(err));
    throw err;
  }
}

run().catch((error) => {
  console.error("Apple demo failed", safeError(error));
  if (safeError(error) === "apple_model_manager_1008") {
    console.error("The system model reported error 1008 during generation. Try Verify-Apple.command from Finder on the Mac. No fixed-input fallback ran.");
  }
  process.exitCode = 1;
});

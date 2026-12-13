import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
const cli = fileURLToPath(new URL("../bin/envshield.mjs", import.meta.url));
const launcher = fileURLToPath(
  new URL("../Start-EnvShield.command", import.meta.url),
);

async function withDashboard(command, args, env, cwd, check) {
  const server = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 20000,
    killSignal: "SIGKILL",
  });
  const closed = once(server, "close");
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let err = "";
  server.stderr.on("data", (chunk) => (err += chunk));
  try {
    // A first launch also prints the result of initializing the local project.
    let line = await lines.next();
    while (!line.done && !line.value.startsWith("Dashboard ")) {
      line = await lines.next();
    }
    assert(!line.done, "Local listener could not start: " + err.trim());
    const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(line.value);
    assert(match);
    await lines.next();
    const { value: ticketFile } = await lines.next();
    const response = await fetch(match[0] + "/api/state", {
      headers: {
        authorization: "Bearer " + fs.readFileSync(ticketFile, "utf8"),
      },
      signal: AbortSignal.timeout(4000),
    });
    assert.equal(response.status, 200);
    await check(await response.json(), match[1]);
    server.kill("SIGTERM");
    const [code] = await closed;
    assert.equal(code, 0);
    assert(!fs.existsSync(ticketFile));
  } finally {
    if (server.exitCode === null && server.signalCode === null)
      server.kill("SIGKILL");
    await closed;
  }
}

function checkMcpOrders(env, session, port, protocolVersion) {
  const modern = protocolVersion === "2026-07-28";
  const meta = modern ? {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": protocolVersion,
      "io.modelcontextprotocol/clientCapabilities": {},
    },
  } : {};
  const handshake = modern ? [{ id: 1, method: "server/discover", params: meta }] : [
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "envshield-test", version: "1" },
      },
    },
    { method: "notifications/initialized" },
  ];
  const messages = [
    ...handshake,
    { id: 2, method: "tools/list", params: meta },
    {
      id: 3,
      method: "tools/call",
      params: { ...meta, name: "list_orders", arguments: { limit: 1 } },
    },
  ];
  const input = messages
    .map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n")
    .join("");
  const output = execFileSync(
    process.execPath,
    [cli, "mcp", "--session", session, "--port", port],
    { input, env, encoding: "utf8", timeout: 8000, stdio: "pipe" },
  );
  const replies = output
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((reply) => reply.id),
    [1, 2, 3],
  );
  if (modern) assert(replies[0].result.supportedVersions.includes(protocolVersion));
  else assert.equal(replies[0].result.protocolVersion, protocolVersion);
  const structured = protocolVersion >= "2025-06-18";
  const shape = replies[1].result.tools.find((tool) => tool.name === "list_orders").outputSchema;
  assert.equal(Boolean(shape), structured);
  assert.deepEqual(replies[2].result.structuredContent,
    structured ? { orders: [{ id: 1, status: "paid" }] } : undefined);
  assert.deepEqual(replies[1].result.tools.map((tool) => tool.name), [
    "session_status",
    "list_references",
    "check_reference",
    "check_permission",
    "payment_status",
    "list_orders",
  ]);
  assert.deepEqual(JSON.parse(replies[2].result.content[0].text), {
    orders: [{ id: 1, status: "paid" }],
  });
}

test(
  "native loopback broker, CLI and MCP share a scoped session",
  { timeout: 25000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-live-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const env = {
      PATH: process.env.PATH,
      ENVSHIELD_HOME: path.join(root, "db"),
    };
    const call = (...args) =>
      JSON.parse(
        execFileSync(process.execPath, [cli, ...args], {
          env,
          encoding: "utf8",
          timeout: 5000,
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
    call("demo-setup");
    const log = path.join(root, "audit.jsonl");
    call("init-checkpoint-log", log);
    env.ENVSHIELD_CHECKPOINT_LOG = log;
    const versions = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25", "2026-07-28"];
    const grant = call("grant", "--cap", String(versions.length + 1));
    const args = [cli, "dashboard", "--port", "0"];
    await withDashboard(process.execPath, args, env, root, (state, port) => {
      assert.equal(state.project, "demo");
      assert.deepEqual(state.checkpointLog, { state: "current", throughEvent: 3, currentEvent: 3 });
      assert(!JSON.stringify(state).includes(log));
      assert.equal(
        call(
          "request",
          "payment_status",
          "--session",
          grant.file,
          "--args",
          '{"id":1}',
          "--port",
          port,
        ).status,
        "paid",
      );
      for (const version of versions)
        checkMcpOrders(env, grant.file, port, version);
      const status = call(
        "request",
        "session_status",
        "--session",
        grant.file,
        "--port",
        port,
      );
      assert.equal(status.remaining.session, 0);
      const atLimit = call("doctor").checkpointLog;
      assert(atLimit.throughEvent > 3 && atLimit.currentEvent === atLimit.throughEvent);
      call("revoke", grant.session);
      assert.throws(
        () =>
          call(
            "request",
            "session_status",
            "--session",
            grant.file,
            "--port",
            port,
          ),
        (e) => e.stderr.toString().includes("session_revoked"),
      );
    });
  },
);

test(
  "Apple launcher rejects a detached copy and resolves a shortcut to the full project",
  { skip: process.platform !== "darwin" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "es apple launcher "));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const project = path.join(root, "EnvShield checkout");
    const downloads = path.join(root, "Downloads");
    const file = "Verify-Apple.command";
    const source = fileURLToPath(new URL("../" + file, import.meta.url));
    const options = { cwd: downloads, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 };
    for (const dir of [downloads, project]) {
      fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
      fs.copyFileSync(source, path.join(dir, file));
    }
    // Neither the working directory nor a stray script identifies the project.
    const copy = path.join(downloads, file);
    for (const partial of [false, true]) {
      if (partial) fs.writeFileSync(path.join(downloads, "scripts/apple-demo.mjs"), "process.exit(42)");
      const result = spawnSync(copy, [], options);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /inside the EnvShield folder/);
      assert.doesNotMatch(result.stderr, /MODULE_NOT_FOUND/);
    }

    for (const dir of ["src", "examples"]) fs.mkdirSync(path.join(project, dir));
    fs.writeFileSync(path.join(project, "package.json"), "{}");
    fs.writeFileSync(path.join(project, "src/apple-check.mjs"), "");
    fs.writeFileSync(path.join(project, "examples/AppleDemo.swift"), "");
    fs.writeFileSync(path.join(project, "scripts/apple-demo.mjs"),
      'console.log("fixture", process.argv.slice(2).join(" "));');
    const link = path.join(downloads, "Run Apple.command");
    fs.symlinkSync(path.join(project, file), link);
    for (const entry of [path.join(project, file), link]) {
      assert.match(execFileSync(entry, [], options), /fixture --record\n$/);
    }
  },
);

test(
  "macOS launcher initializes and reopens a private store from another directory",
  { skip: process.platform !== "darwin", timeout: 45000 },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-mac-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const env = {
      HOME: root,
      PATH: process.env.PATH,
      ENVSHIELD_PORT: "0",
      ENVSHIELD_HOME: path.join(root, "local state"),
    };
    await withDashboard(launcher, [], env, root, (state) => {
      assert.equal(state.project, "local");
      assert.equal(state.revision, 0);
    });
    execFileSync(process.execPath, [cli, "init", "--project", "second"], { env });
    await withDashboard(launcher, [], env, root, (state) => {
      assert.deepEqual(state.projects.map((p) => p.id), ["local", "second"]);
    });
  },
);

// Run the official TypeScript SDK from plain JS. CI installs it outside the app.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const [version, cli, session, port] = process.argv.slice(2);
const modern = version === "v2";
const { Client } = modern
  ? require("@modelcontextprotocol/client")
  : require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = modern
  ? require("@modelcontextprotocol/client/stdio")
  : require("@modelcontextprotocol/sdk/client/stdio.js");

async function exercise() {
  const client = new Client(
    { name: "envshield-integration", version: "1.0.0" },
    modern ? { versionNegotiation: { mode: "auto" } } : {},
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, "mcp", "--session", session, "--port", port],
    env: {},
  });
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  try {
    await client.connect(transport);
    if (modern) {
      assert.equal(client.getProtocolEra(), "modern");
      const info = await client.discover();
      assert(info.supportedVersions.includes("2026-07-28"));
    }
    assert.equal(client.getServerVersion().name, "envshield");
    if (!modern) await client.ping();
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), [
      "session_status", "list_references", "check_reference", "check_permission", "payment_status",
    ]);
    assert(tools.every((tool) => tool.outputSchema?.type === "object"));
    assert.equal((await call("session_status")).structuredContent.remaining.session, 1);
    assert.equal((await call("list_references")).structuredContent.references.length, 1);
    assert.equal((await call("check_reference", {
      reference: "envshield://demo/MOCK_API_KEY",
    })).structuredContent.available, true);
    assert.equal((await call("check_permission", { operation: "orders.list" })).structuredContent.allowed, false);
    const payment = await call("payment_status", { id: 1 });
    assert.deepEqual(payment.structuredContent, { status: "paid" });
    assert.deepEqual(JSON.parse(payment.content[0].text), payment.structuredContent);
    const denied = await call("payment_status", { id: 2 });
    assert.equal(denied.isError, true);
    assert.equal(denied.content[0].text, "session_quota");
    assert.equal(denied.structuredContent, undefined);
    const signal = once(process.stdin, "data");
    process.stdout.write("revoke\n");
    await signal;
    process.stdin.pause();
    await assert.rejects(client.listTools(), (error) => error.code === -32001);
    assert.equal((await call("payment_status", { id: 1 })).content[0].text, "session_revoked");
  } finally {
    await client.close();
  }
}
exercise().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

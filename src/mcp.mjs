import { nameFor, toolsList } from "./broker.mjs";
import { lines } from "./framing.mjs";
import { ensure, plain, safeError } from "./common.mjs";
import { known } from "./policy.mjs";
import { matchesOutput, outputSchemas } from "./mcp-results.mjs";

const legacy = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const modern = "2026-07-28";
const supported = [modern, ...legacy];
const serverInfo = { name: "envshield", version: "0.3.0" };
const capabilities = { tools: {} };
const versionKey = "io.modelcontextprotocol/protocolVersion";
const capabilitiesKey = "io.modelcontextprotocol/clientCapabilities";
const identityKey = "io.modelcontextprotocol/clientInfo";
const noCache = { ttlMs: 0, cacheScope: "private" };
const serverMeta = { "io.modelcontextprotocol/serverInfo": serverInfo };

// Discover the current task's tools without reserving an operation. Every call
// still goes through dispatch, including calls from clients with a cached list.
async function sessionTools(call) {
  const { operations } = await call({ tool: "session_status", args: {} });
  ensure(
    Array.isArray(operations) &&
      operations.length > 0 &&
      operations.every((op) => typeof op === "string" && known(op)),
    "invalid_session_scope",
  );
  const names = new Set([
    "session_status",
    "list_references",
    "check_reference",
    "check_permission",
    ...operations.map(nameFor),
  ]);
  return toolsList.filter((tool) => names.has(tool.name));
}

export async function serveMCP(input, output, call) {
  let negotiated, ready = false;
  const write = (o) =>
    output.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  const error = (id, code, message, data) => write({ id, error: { code, message, data } });
  for await (const line of lines(input)) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      error(null, -32700, "Parse error");
      continue;
    }
    if (!plain(r) || r.jsonrpc !== "2.0" || typeof r.method !== "string") {
      error(null, -32600, "Invalid request");
      continue;
    }
    if (r.id === undefined) {
      if (negotiated && r.method === "notifications/initialized") ready = true;
      continue;
    }
    if (typeof r.id !== "string" && !Number.isSafeInteger(r.id)) {
      error(null, -32600, "Invalid request");
      continue;
    }
    const invalid = () => error(r.id, -32602, "Invalid params");
    const meta = r.params?._meta;
    if ((r.params !== undefined && !plain(r.params)) || (meta !== undefined && !plain(meta))) {
      invalid();
      continue;
    }
    // The modern envelope applies to this request alone. Client identity and
    // capabilities have no role in authorization or choosing the task grant.
    const perRequest = r.method === "server/discover" ||
      [versionKey, capabilitiesKey, identityKey].some((key) => Object.hasOwn(meta ?? {}, key));
    if (perRequest) {
      const version = meta?.[versionKey], client = meta?.[identityKey];
      if (typeof version !== "string" || !plain(meta[capabilitiesKey]) ||
          (client !== undefined && (!plain(client) || typeof client.name !== "string" ||
            typeof client.version !== "string"))) {
        invalid();
        continue;
      }
      if (version !== modern) {
        error(r.id, -32022, "Unsupported protocol version", { supported, requested: version });
        continue;
      }
    }
    const reply = (result) => write({
      id: r.id,
      result: perRequest ? { resultType: "complete", _meta: serverMeta, ...result } : result,
    });
    if (r.method === "server/discover") {
      reply({ supportedVersions: supported, capabilities, ...noCache });
      continue;
    }
    if (r.method === "initialize" && !perRequest && !negotiated) {
      const version = r.params?.protocolVersion;
      negotiated = legacy.includes(version) ? version : legacy[0];
      reply({ protocolVersion: negotiated, capabilities, serverInfo });
      continue;
    }
    if (!perRequest && r.method === "ping") {
      reply({});
      continue;
    }
    if (!perRequest && !ready) {
      if (negotiated) error(r.id, -32002, "Initialization required");
      else invalid();
      continue;
    }
    const structured = perRequest || negotiated === "2025-11-25" || negotiated === "2025-06-18";
    if (r.method === "tools/list") {
      try {
        const tools = await sessionTools(call);
        reply({
          ...(perRequest ? noCache : {}),
          tools: structured
            ? tools.map((tool) => ({ ...tool, outputSchema: outputSchemas[tool.name] }))
            : tools,
        });
      } catch {
        error(r.id, -32001, "Session tools unavailable");
      }
      continue;
    }
    if (r.method === "tools/call") {
      const name = r.params?.name, args = r.params?.arguments;
      if (typeof name !== "string" || !Object.hasOwn(outputSchemas, name) ||
          (args !== undefined && !plain(args))) {
        invalid();
        continue;
      }
      try {
        const result = await call({ tool: name, args: args ?? {} });
        ensure(matchesOutput(outputSchemas[name], result), "invalid_tool_result");
        reply({
          content: [{ type: "text", text: JSON.stringify(result) }],
          ...(structured ? { structuredContent: result } : {}),
        });
      } catch (e) {
        reply({
          isError: true,
          content: [{ type: "text", text: safeError(e) }],
        });
      }
      continue;
    }
    error(r.id, -32601, "Method not found");
  }
}

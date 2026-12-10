import { toolsList } from "./broker.mjs";
import { lines } from "./framing.mjs";
import { plain, safeError } from "./common.mjs";

export async function serveMCP(input, output, call) {
  const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
  let initialized = false,
    ready = false;
  const write = (o) =>
    output.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  const error = (id, code, message) => write({ id, error: { code, message } });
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
      if (initialized && r.method === "notifications/initialized") ready = true;
      continue;
    }
    if (!["string", "number"].includes(typeof r.id)) {
      error(null, -32600, "Invalid request");
      continue;
    }
    const reply = (result) => write({ id: r.id, result });
    if (r.method === "initialize" && !initialized) {
      initialized = true;
      reply({
        protocolVersion: versions.includes(r.params?.protocolVersion)
          ? r.params.protocolVersion
          : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "envshield", version: "0.2.0" },
      });
      continue;
    }
    if (r.method === "ping") {
      reply({});
      continue;
    }
    if (!ready) {
      error(r.id, -32002, "Initialization required");
      continue;
    }
    if (r.method === "tools/list") {
      reply({ tools: toolsList });
      continue;
    }
    if (r.method === "tools/call") {
      try {
        const result = await call({
          tool: r.params?.name,
          args: r.params?.arguments ?? {},
        });
        reply({ content: [{ type: "text", text: JSON.stringify(result) }] });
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

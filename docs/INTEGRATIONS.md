# Agent integrations

## Pick the boundary first

Use the included WebAssembly guest to demonstrate isolated execution without an account, network or container daemon. Install the broker and any host-side MCP bridge in a trusted location. A coding agent with the broker owner's OS rights can bypass the product by reading or editing that owner's files. Do not launch an untrusted editor from the private broker account. A separate OS identity on the same machine can use the loopback broker if it can read only its own short-lived session file. Broader editor filesystem and network restrictions must be enforced separately.

## Free deterministic guest

```sh
npm run demo
node bin/envshield.mjs grant --ops payments.status,orders.list --cap 2 --minutes 5 --out /private/agent/task.session
node bin/envshield.mjs run examples/task.wasm --session /private/agent/task.session
```

Replace /private/agent with an existing private directory you own. The guest file and readable WAT source ship together. The guest exports step(index, previous) -> i32 and has no imports or memory. Returning 101–103 selects a payment record, 201–205 selects a bounded order list, and zero finishes. The previous numeric result is a status code or a row count. Each step is instantiated in a fresh process with an empty environment and a 1.2-second deadline. A task gets at most 12 steps. The host validates the guest's selected operation against its bearer and projects the result. Do not pass arbitrary native programs to this launcher.

## Stdio MCP

1. Start the trusted broker using npm run dashboard. The CLI and MCP use its loopback agent route. Selecting the dashboard ticket is necessary only for browser administration.
2. Issue a grant in the trusted terminal. Restrict the operation subset, lifetime and request cap. Put the file in the private identity that will run the adapter, with permissions 0600 and matching ownership. For same-account experimentation use only synthetic data.
3. Configure a client using absolute paths to Node, the installed EnvShield CLI and its session file. Keep these settings outside repositories an agent can modify. The project protection command emits an inert configuration example for review.
4. Ask the agent to check the status of synthetic payment 1 and list the first two orders. It can inspect its remaining budget with session_status.

The bridge implements newline-delimited JSON-RPC over stdio. It supports tools/list, tools/call, ping, the initialized notification, and version negotiation across the 2024-11-05, 2025-03-26, 2025-06-18 and 2025-11-25 revisions. Standard output carries protocol messages only. The native host test starts the CLI bridge for each revision, lists the available tools and requests one synthetic order from a running broker. A final quota check accounts for all four calls and a payment lookup through the CLI.

Installed Claude Code 2.1.326 reported Connected in a disposable config. Native 2026-era discovery, live model-driven tool use and other installed clients were outside this run. Use a client supporting initialization-era stdio or its compatibility fallback.

### Codex

User-owned config.toml entry. Set the executable path to your installed Node binary.

```toml
[mcp_servers.envshield]
command = "/absolute/path/to/node"
args = ["/trusted/EnvShield/bin/envshield.mjs", "mcp", "--session", "/private/agent/task.session"]
```

[Official Codex MCP configuration](https://developers.openai.com/codex/mcp/)

### Claude Code

```sh
claude mcp add --transport stdio --scope user envshield -- /absolute/path/to/node /trusted/EnvShield/bin/envshield.mjs mcp --session /private/agent/task.session
```

[Official Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)

### Cursor and compatible JSON configuration

Use the client's user-owned MCP settings. This is the documented mcpServers shape. The historical Cursor documentation URL redirected to the current product's Agents Window documentation during verification. Compatibility with a particular installed Cursor release needs a client smoke test.

```json
{"mcpServers":{"envshield":{"command":"/absolute/path/to/node","args":["/trusted/EnvShield/bin/envshield.mjs","mcp","--session","/private/agent/task.session"]}}}
```

[Cursor documentation entry point](https://cursor.com/docs/context/mcp)

### VS Code

Use **MCP: Open User Configuration** and add the server in the servers object.

```json
{"servers":{"envshield":{"type":"stdio","command":"/absolute/path/to/node","args":["/trusted/EnvShield/bin/envshield.mjs","mcp","--session","/private/agent/task.session"]}}}
```

[Official VS Code MCP configuration](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)

Tool approval prompts are controlled by each client. Approving a broker policy once removes repeated EnvShield credential prompts. It cannot suppress approval prompts imposed by a client.

### Custom clients

Call the eight typed tools in docs/API.md through the same stdio protocol or POST /api/agent with a session bearer. Use envshield request payment_status --args '{"id":1}' --session /private/agent/task.session for a terminal smoke test. The client bridge opens only a loopback connection and never opens the vault.

[Initialization-era MCP stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

## GitHub core REST quota

Use this optional operation when a project already has a protected `GITHUB_TOKEN`. In **Access policies**, review the candidate and add `github.rate_limit` to the chosen agent's operation list. For a quota-only agent, its entire list should be `["github.rate_limit"]`. Include `envshield://PROJECT/GITHUB_TOKEN` in the references, replacing PROJECT with the actual project ID. Approve the policy and issue a fresh grant. Existing identity-only policies require an explicit change.

From the agent account, use the session file issued for this task. Pass the port printed by the launcher.

```sh
./bin/envshield.mjs request github_rate_limit --session /private/agent/task.session --port 4318
```

The reply contains the core request allowance, remaining requests and the reset time in Unix seconds. Other resource limits, account metadata and response headers stay inside the broker. This endpoint accepts installation tokens. The separate identity operation requires a user token. [GitHub rate limits](https://docs.github.com/en/rest/rate-limit/rate-limit) · [GitHub user identity](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)

## Native container agent · experimental

The optional runner gives a locally built image JSON-line access to the broker. It attaches only stdin and stdout. No host mounts or keys are passed. The image runs non-root with no external network, read-only root, dropped capabilities, privilege escalation disabled and CPU, PID and memory limits. Standard error is discarded. The relay bounds line size, task steps and elapsed time. Use a reviewed offline image and a runtime you administer. Runtime-level networking and process isolation require validation on your host.

```sh
podman build -f isolation/Containerfile -t envshield-agent:local .
node bin/envshield.mjs container envshield-agent:local --session /private/agent/task.session
```

A base image must already exist or be downloaded once. Runtime launch uses --pull=never. On Apple Silicon, Podman runs Linux containers in a local VM. The core demonstration uses the built-in WebAssembly guest. The Ubuntu CI job builds this image with Docker and checks the synthetic payment and order results.

[Podman run options](https://docs.podman.io/en/latest/markdown/podman-run.1.html) · [Network isolation mode](https://docs.docker.com/engine/network/drivers/none/)

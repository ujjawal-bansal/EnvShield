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

The bridge exchanges newline-delimited JSON-RPC messages over stdio. Standard output carries only protocol messages. Each process uses one short-lived grant. Start a separate bridge for each independent task.

### MCP compatibility

| Tested revision | Connection setup | Successful tool result |
|---|---|---|
| `2024-11-05`, `2025-03-26` | `initialize`, then `notifications/initialized` | JSON in a text block |
| `2025-06-18`, `2025-11-25` | Same handshake | Matching text and `structuredContent`, with an `outputSchema` on each listed tool |
| `2026-07-28` | Request metadata on every request. `server/discover` is optional. | Both result formats, plus `resultType` and server identity |

The host test starts the CLI bridge for each revision and lists one synthetic order through a live broker. The five order calls and a CLI payment lookup share a six-request quota. The bridge implements tool discovery and calls. It does not provide MCP over HTTP, resources, subscriptions, prompts or model sampling. The separate HTTP agent route speaks the [EnvShield API](API.md).

Each discovery request reads the active grant. For example, an orders-only grant exposes `list_orders` and the four session helpers. A client that calls a hidden operation directly still receives a broker denial. Reconnect with a fresh session file after revocation or expiry.

Claude Code 2.1.326 reported Connected in a disposable config. The [interactive validation](VALIDATION.md) used JSON-RPC over the CLI's stdio connection. Native editor tool selection remains unverified.

### Reproduce the SDK tests

The offline demo and `npm run test:host` require no MCP packages. The optional SDK tests install three client libraries in temporary folders. Run the following from the checkout with Node 26, npm and Python 3.12 or 3.13. The installation requires registry access. Each test runs a local synthetic broker and a fresh grant. No model account, API key or editor configuration is needed.

```sh
(
  set -e
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  npm install --prefix "$work/js" --ignore-scripts --no-audit --no-fund --no-save --no-package-lock @modelcontextprotocol/sdk@1.32.2 @modelcontextprotocol/client@2.5.0
  python3 -m venv "$work/py"
  "$work/py/bin/python" -m pip install --only-binary=:all: mcp==1.30.0
  export NODE_PATH="$work/js/node_modules"
  export ENVSHIELD_TEST_PYTHON="$work/py/bin/python"
  npm run test:mcp-clients
)
```

The TypeScript clients use a payment-only grant. The v2 test requires negotiation of the 2026 revision. The Python client receives only order access. Each client compares the two result formats, exhausts its one-request allowance and checks that the live connection loses access after the broker revokes the grant.

### Apple Foundation Models on Mac

The optional [Swift example](../examples/AppleDemo.swift) uses the Mac's on-device model with two synthetic tools. It requires Apple silicon, macOS 26 or later, a Swift toolchain with the Foundation Models SDK and access to the local model service. It uses no provider API key. Run these commands separately from the repository root.

| Command | What it checks |
|---|---|
| `npm run test:swift` | Compiles the client and calls the two tool bindings concurrently with fixed inputs. This works without model generation. |
| `npm run demo:apple` | Asks the model to check payment 1 and list the first two orders. A missing model, failed generation or unexpected tool calls fail the run. |

The Node runner starts a temporary loopback broker with a two-request grant that expires in two minutes. It starts Swift with an empty environment and keeps the grant in Node. Swift sends MCP messages over pipes. The runner checks actual arguments, projected responses, the exhausted quota, revocation and the audit chain. It prints the verified records and removes the disposable store. This same-account sample is for synthetic data. A native client still has the filesystem rights of its OS account.

For a Finder launch, double-click **Verify-Apple.command** inside the checkout. This uses the live model path. A successful run prints `Verified Apple on-device tool calls with synthetic data.` The fixed-input command explicitly reports that it did not invoke a model. Both paths compare the text and structured MCP responses and confirm the revoked grant is denied.

If Terminal reports `MODULE_NOT_FOUND` for `Downloads/scripts/apple-demo.mjs`, the launcher was copied without its project. The model check has not started. Open the original launcher in the full project, or run `./Verify-Apple.command` from its root. A detached copy of the updated launcher prompts for the trusted project folder in an interactive Terminal. Drag that folder into Terminal and press Return. For a reusable shortcut, create a Finder alias of the original launcher and move the alias.

If the system reports `apple_model_manager_1008`, the model service failed during generation. Availability alone does not establish successful inference. Retry the live check in a normal interactive Mac session with the local model available. The runner reports a fixed error category and does not log framework diagnostics, substitute fixed inputs or switch to a cloud model.

The Finder launcher runs `node scripts/apple-demo.mjs --record`. Open **Integrations → Apple Foundation Models** in the live console for the latest result. The page checks for updates every ten seconds while visible. Only a completed, live two-tool run can record success. The ordinary console-only demo and fixed-input checks leave this record alone.

The launcher saves a local status, time, build fingerprint and optional error category in `build/apple-check.json`. The dashboard omits the fingerprint. A changed broker or client, Node version or OS build makes the prior result stale when the broker restarts. A run still marked in progress after seven minutes also appears stale. This file is editable by its owner. Exclude it from independent security or release approval decisions.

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

Use the [Node.js backend client](QUICKSTART.md), the ten [typed tools](API.md#agent-tools) over stdio or POST /api/agent with a session bearer. Run `envshield mcp-config --session /private/agent/task.session --port 4317` to generate client JSON for an existing session. Use envshield request payment_status --args '{"id":1}' --session /private/agent/task.session for a terminal smoke test. The client bridge opens only a loopback connection and never opens the vault.

For `2026-07-28`, put the protocol version and client capabilities in `params._meta` on each request. The example below lists tools without a preceding handshake.

```json
{"jsonrpc":"2.0","id":"list-1","method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}
```

[Stdio with initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) · [Per-request stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) · [Discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover) · [Tool results](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)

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

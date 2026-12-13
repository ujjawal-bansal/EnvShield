# Local API and operation contract

The broker binds IPv4 loopback on port 4317 by default. The Host header must exactly match the declared loopback address and port. A browser Origin, when supplied, must match that origin. JSON requests use application/json. The server rejects request bodies above 32 KiB. Denied requests receive a JSON error code and HTTP 403. The HTTP listener caps concurrent agent requests at 16 and returns 429 with Retry-After when saturated. The agent cap applies to one server process; the socket limit is 64 across all routes. Only bundled assets are public. The service disables caching and framing.

| Route | Authorization | Input or response |
|---|---|---|
| GET / | Public | Dashboard shell. The code and style assets are available at /app.js and /style.css |
| GET /api/state?project=demo | Admin ticket | Inventory, policy, usage, synthetic canary, checks, recent events and report |
| POST /api/admin | Admin ticket | JSON with action and its typed arguments |
| POST /api/agent | Session bearer | JSON with tool and args; returns the projected result |

The launcher writes a fresh private ticket for each server process. Select it in the dashboard. It lives only in page memory and expires when the server exits. Each agent session holds a different random 256-bit capability. Only its SHA-256 digest is kept in the broker database. A private grant file carries the bearer to the trusted launcher or agent-only identity. Do not commit either file.

### Checkpoint status

The administrator response from `GET /api/state` includes `checkpointLog`. When automatic publication is off, this field is null. Otherwise it reports a broker-wide state.

| State | Meaning |
|---|---|
| `current` | `throughEvent` matches `currentEvent` at the time of inspection. |
| `behind` | The latest committed audit event is ahead of the local automatic log. Check the next refresh and investigate persistent lag. |
| `unavailable` | The broker could not verify the log. Check storage and permissions. |
| `restart` | A database commit succeeded but checkpoint publication failed. Reconcile the change before retrying. |

The response excludes the log path, signatures and tags. The [operating guide](OPERATIONS.md#automatic-checkpoints) covers restart and recovery. If an operation returns `checkpoint_publication_failed_after_commit`, inspect the recorded outcome before sending another request. A lockdown or revocation can take effect even when the log is unavailable.

When a separate account is configured, compare `retainedThroughEvent` with `currentEvent` in addition to checking the local state. A current local log may still be ahead of the custodian's copy.

### Apple check status

The administrator response also includes an installation-wide `appleCheck`. Its state is one of `unsupported`, `untested`, `running`, `passed`, `failed`, `stale` or `unreadable`. The last attempt may include a timestamp in milliseconds and a fixed failure category. This read-only status never starts the model. Agent tools do not expose it.

## Agent tools

| Tool | Arguments | Result or restriction |
|---|---|---|
| session_status | {} | Session ID, project, expiry, revision, operations and remaining capacities |
| list_references | {} | Names and availability for this task's credential-bearing operations |
| check_reference | reference | Boolean availability for this task; monitored synthetic decoys trigger their configured action |
| check_permission | operation | Boolean grant decision for a named operation. Runtime limits are checked at admission |
| payment_status | id, integer 1–3 | status equal to paid, pending or declined. Fixed GET /v1/payments/:id over a private channel |
| list_orders | limit, integer 1–5 | Bounded synthetic id/status rows, sorted by ID |
| github_identity | {} | accountType equal to User, Organization or Bot. Optional GET https://api.github.com/user and the GITHUB_TOKEN binding |
| github_rate_limit | {} | Core REST quota as integer fields `limit`, `remaining` and `resetAt` (Unix seconds). Fixed GET https://api.github.com/rate_limit with the GITHUB_TOKEN binding |
| mysql_queue_summary | {} | `mysql.queue_summary` returns integer waitingCount and averageWaitMinutes from a local view. It requires MYSQL_QUEUE_DSN and a broker-configured socket. |
| razorpay_payment_status | id matching `^pay_[A-Za-z0-9]{8,32}$` | `razorpay.status` requires RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET. Returns only status, one of created, authorized, captured, refunded or failed. |

See the [Node client and connector setup](QUICKSTART.md). Neither operation accepts SQL, arbitrary URLs or customer records.

The two GitHub tools require separate policy grants. A quota lookup uses one EnvShield task request and zero simulated cost units. GitHub's quota snapshot describes the provider's core REST window. Other calls can change it before the next request.

MCP `tools/list` checks the session with the broker on every discovery request. It returns the four session helpers above and the operation tools in that grant. Discovery consumes no task quota. A revoked or expired session, an unreachable broker or an invalid scope produces JSON-RPC error `-32001` without a tool list. An exhausted grant still shows its scope. The broker checks remaining capacity at call time, including for clients with cached tool definitions.

For the [five tested MCP revisions](INTEGRATIONS.md#mcp-compatibility), each successful result must match the tool’s declared fields and types. Unexpected response fields, including nested ones, produce `invalid_tool_result` without returning the original payload. Clients using the June 2025 revision or newer receive the same successful value as serialized text and structured data. Tool execution errors have `isError: true` and a text code only.

With `2026-07-28`, `server/discover` reports supported versions and capabilities. It does not list session tools. Discovery and tool listings use private caching with a zero lifetime. Missing required request metadata returns `-32602`. Unsupported per-request versions return `-32022` with the requested and supported versions. Client-supplied identity and capabilities confer no permissions. Earlier revisions retain initialization and ping.

Extra fields are rejected. Common outcomes include policy_denied, reference_unavailable, invalid_arguments, session_expired, session_revoked, rate_limit, session_quota, daily_quota, budget_exhausted, lockdown, canary_detected, redirect_blocked, upstream_schema and upstream_denied. Invalid bearers cannot enumerate projects.

Example request and response:

```json
{"tool":"payment_status","args":{"id":1}}
```

```json
{"status":"paid"}
```

## Administration

| Action | Additional fields | Effect |
|---|---|---|
| compile | project | Suggest a manifest from recognized reference names and an available synthetic database |
| shadow | project, policy | Compare candidate grants and limits, replay the available operation window |
| approve | project, policy, expected | Install the candidate at the expected revision and revoke project sessions |
| grant | project, agent; optional ops, minutes, cap | Create an owner-only session file. Returns its path and ID |
| revoke | session | Revoke the specified session |
| disable or enable | project, name | Toggle future use of the reference |
| lockdown or resume | none | Globally revoke and pause, or allow fresh grants |
| verify | none | Run isolated disposable checks, persist the sanitized report |

The timeline shows the latest project events from a bounded recent window. CLI audit exports the complete recorded history. The dashboard updates the overview, timeline and alerts every ten seconds. Reports and audit exports are generated locally. Shadow mode models full policy grants from admitted and comparable denied operations in its trace. It cannot reconstruct truncated history, upstream outcomes or task-specific narrowing. Replay never performs an external operation.

## Storage

| Table | Contents |
|---|---|
| projects and history | Project ID, trusted manifest JSON, revisions |
| workspaces | Trusted registration of a protected root for local health checks |
| secrets | Project, reference name, AES-GCM record, enabled flag, synthetic mock verifier |
| sessions | Hashed capability, project, agent, expiry, revocation flag, task ops and hard cap |
| uses | UTC timestamp, session, project, reserved simulated units |
| events | Ordered, HMAC-authenticated allowlisted event JSON |
| settings | Global lockdown flag |

Schema 2 adds signed current policies, the store identity, key proof and authenticated audit head. The original schema is src/001.sql; src/integrity.mjs applies the versioned changes transactionally. Future migrations must advance user_version transactionally. A newer on-disk schema is rejected. The synthetic database has its own file and orders(id INTEGER PRIMARY KEY, status TEXT NOT NULL).

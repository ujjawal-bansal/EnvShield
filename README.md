# EnvShield

**Let AI do the work, not own your secrets.**

EnvShield lets a developer authorize an agent to perform a particular job without giving it the underlying API key. A short-lived grant might allow a payment lookup and five read-only database queries. The broker owns the credential, validates each operation, calls the service and returns a small, typed result.

The local demonstration costs **₹0**, works offline after Node is installed and needs no npm dependencies. It includes an authenticated synthetic payment service, a separate orders database, an isolated deterministic agent and an administrator dashboard. This is an engineering release with a documented trust model and recorded test results. Production deployment needs independent review.

## Use EnvShield 0.3.0 in an existing project

Install this [tested revision](https://github.com/ujjawal-bansal/EnvShield/commit/bc72598e77010e72beb0d67992e36365b9799623) from GitHub in a fresh Node.js project. This uses a specific commit and works without an npm account.

```sh
npm install --ignore-scripts --save-exact "https://codeload.github.com/ujjawal-bansal/EnvShield/tar.gz/bc72598e77010e72beb0d67992e36365b9799623"
npx --no-install envshield help
```

The [QueueLite setup guide](docs/QUICKSTART.md) covers local tarball installation, preview, policy approval and a scoped backend client. To build and test a candidate from a trusted Git checkout, run [npm run release:check](docs/SECURITY-REVIEW.md#prepare-a-review-copy). It keeps the checkout's private flag intact and publishes nothing.

In a test app with package.json, `npx --no-install envshield init` creates a project named for the folder. Run `npx --no-install envshield protect` to preview the current directory. Review before adding `--apply`. Your backend must call a supported operation. Existing database drivers cannot authenticate with reference strings.

| Operation | Returned data | Verified scope |
|---|---|---|
| `mysql.queue_summary` | Waiting count and average elapsed minutes | Private MySQL view on [Ubuntu](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49072498764/job/150949061975) and [macOS arm64](docs/VALIDATION.md#local-checks-on-1213-december-2026) |
| `razorpay.status` | Status of one payment by ID | Synthetic HTTPS fixture passed. [Test Mode merchant check](docs/QUICKSTART.md#razorpay-payment-status) available, merchant validation pending. |

## Launch the dashboard from source

For a fresh Mac installation, extract the whole ZIP and double-click **Start-EnvShield.command** inside it. Open **http://127.0.0.1:4318**. Click **Choose file**, press **Command + Shift + G** and paste the full `.ticket` path printed in Terminal. Press Return to select it. [Operating guide, v1 copy upgrade and deployment checks](docs/OPERATIONS.md).

By default, new stores keep their raw key in a separate private directory. The development branch also supports [optional macOS Keychain storage](docs/OPERATIONS.md#macos-keychain). Startup validates the database's key binding, the ordered audit log, its authenticated head and signed current policies. To detect a rollback to an older, internally consistent database, keep a signed checkpoint or [enable automatic checkpoints](docs/OPERATIONS.md#automatic-checkpoints) on separate protected storage. Use a dedicated OS identity when deploying these controls.

The current branch also supports [checkpoints held by a separate OS account](docs/OPERATIONS.md#separate-account-retention). Settings shows which events are covered by that account. See the [independent review brief](docs/SECURITY-REVIEW.md) for the remaining deployment review.

## Run the project

Use macOS or Linux with **Node.js 24.10 or later** and npm. The delivered build was exercised on Apple Silicon with Node 26.13.1. Check the version from a terminal in the extracted EnvShield directory.

```sh
node --version
npm run demo
npm test
npm run verify
npm run dashboard
```

The demo creates private state in ~/.envshield, registers a synthetic project, authorizes one task, retrieves payment 1 and two order rows, records a denied operation and revokes its task. The expected payment result is paid. The expected order states are paid and pending. No provider token is required. For an independent rehearsal, set ENVSHIELD_HOME to a new private directory outside your checkout. Repeated runs against the same home consume the same daily budgets.

Open **http://127.0.0.1:4317** and select the private dashboard ticket file whose path the command prints. Stop the process with Ctrl+C. An optional alternate port is available with npm run dashboard -- --port 4318. Pass the same port to request or mcp. The browser sends the ticket only to the local admin API and retains it in page memory.

**Open [the recorded dashboard](reports/EnvShield-Demo.html)** directly in a browser to explore a synthetic session without starting a server. Its graphs and decisions come from actual broker operations on a scripted fixture clock. It has working navigation, filtering, theme selection and exports. Mutations require the live console.

On a MacBook Air M1, use a native arm64 build of Node. The default demo needs no compiler, Xcode project, GPU, container VM, account, billing card, cloud deployment or model download. The optional Keychain module requires Apple Command Line Tools and matching Node headers. All examples below use envshield as shorthand for node bin/envshield.mjs. Running ./bin/envshield.mjs directly also works from the extracted repository on POSIX systems.

## What is implemented

| Area | Working behavior |
|---|---|
| Encrypted vault | Per-project AES-256-GCM records, authenticated reference bindings, safe inventory, add/rotate/disable/delete, encrypted backups and key-assisted recovery |
| Master key | Private file by default, externally supplied file or optional macOS Keychain entry. The selected provider must supply the same key on every start. |
| Project migration | Recursive bounded dotenv discovery, dry-run, no-clobber import, opaque references, Git ignore rules, opt-in Git hook and an inert MCP configuration example |
| Permission compiler | Deterministic candidates from recognized variable names and the configured fixture database. Explicit admin approval installs a private trusted revision |
| Task authorization | Project, agent and operation scope; bounded lifetime, optional narrower grants, revocation and global lockdown |
| Network and DB gateways | GitHub and Razorpay HTTPS lookups, read-only SQLite orders and an optional aggregate query over a local MySQL socket |
| Budget firewall | Atomic request reservation, session cap, rolling rate, UTC daily quota, simulated spending, quota alerts |
| Monitoring | Chronological HMAC-chained events, optional automatic checkpoints, searchable audit export, monitored synthetic canaries and configurable revocation |
| Policy simulation | Grant differences, changed limits, recorded operation replay, unused-grant review and revision history |
| Agent interfaces | Node.js SDK with TypeScript declarations, isolated local Wasm guest, stdio MCP, loopback JSON API, deterministic demo agent, experimental native-container relay |
| Assurance | Disposable defensive verification fixtures, downloadable reports, configuration score with weighted evidence and real remediation steps |
| Dashboard | Dark/light responsive interface for projects, references, agents, timelines, budgets, policies, compilation, replay, controls, integrations and health |

The optional GitHub adapter supports two independently approved operations. `github_identity` returns the account type. `github_rate_limit` returns the core REST limit, remaining requests and reset time. Both use the project's encrypted `GITHUB_TOKEN` binding. Existing identity grants cover only the account lookup. [Configure a quota-only agent](docs/INTEGRATIONS.md#github-core-rest-quota)

MCP clients discover only the tools in their current grant and four session helpers. The [compatibility table](docs/INTEGRATIONS.md#mcp-compatibility) covers five stdio revisions, including per-request discovery and structured results.

On a compatible Mac, [try the optional Swift client](docs/INTEGRATIONS.md#apple-foundation-models-on-mac) with `npm run test:swift` for fixed inputs or `./Verify-Apple.command` from the project root for a live check. Both use a fresh synthetic store. In a [verified local run](docs/VALIDATION.md#apple-foundation-models), Apple’s on-device model selected the payment and order tools. **Integrations → Apple Foundation Models** shows the latest live result on your Mac.

## Why EnvShield exists

Encrypted dotenv files solve a storage problem. An application that receives a decrypted environment can read its values. A coding agent with a shell can often do the same. EnvShield gives the task an operation vocabulary. The broker controls the destination, authentication header, argument range and response fields for each operation. This works naturally for repeatable, bounded tasks such as checking a payment state. It deliberately requires adapter engineering for new services.

The combination worth evaluating is a small offline demonstration of **operation-level delegation, projected responses, policy replay and repeatable enforcement evidence**. Credential brokering, secret references, time-limited grants and agent proxies all have precedents.

## Competitor comparison

This table compares documented workflows, without claiming feature exclusivity or pricing equivalence.

| Existing tool | Documented capability | EnvShield's emphasis |
|---|---|---|
| Infisical / Agent Vault | Agent credential proxy, service bundles, egress policy and time-limited grants | A small typed operation catalog, offline mock and query gateways, explicit response projection and replayable verification fixtures. [Agent Vault](https://github.com/Infisical/agent-vault) |
| HashiCorp Vault | Database secrets engines issue credentials with configurable roles and lifetimes | The demonstrated agent delegates a fixed query to a local read-only gateway. [Database secrets engine](https://developer.hashicorp.com/vault/docs/secrets/databases) |
| Doppler | CLI and SDK delivery of application secrets | Mediated agent operations with task quotas and bounded responses. [Secrets access](https://docs.doppler.com/docs/accessing-secrets) |
| dotenvx | Dotenv encryption, key custody and agent-related controls | A private broker enforces the service template even if the agent edits a project manifest. [Documentation](https://dotenvx.com/docs/) |
| Varlock | Declarative sensitive environment schema and domain-scoped proxy integrations | Session-specific operation quotas, SQL projection and observed-event shadow simulation. [Varlock](https://varlock.dev/) |
| 1Password | CLI references identify secret items and fields for integrations | References bind a credential to a specific broker operation, with per-use admission and monitoring. [Secret references](https://developer.1password.com/docs/cli/secret-references/) |

## Architecture

```mermaid
flowchart TD
  Admin[Trusted developer] -->|review and approve| Policy[Private policy and session store]
  Guest[Isolated guest] -->|numeric task selection| Broker[Credential broker]
  Client[MCP client] -->|typed operation| Broker
  Policy --> Broker
  Vault[Encrypted vault] --> Broker
  Broker -->|fixed HTTP request| Pay[Synthetic payment service]
  Broker -->|bounded query| DB[Read-only orders worker]
  Broker -->|optional fixed TLS request| GitHub[GitHub identity or quota]
  Broker --> Audit[Authenticated activity log]
```

```mermaid
flowchart TD
  Call[Agent tool call] --> Session{Grant active?}
  Session -->|No| Deny[Record denial]
  Session -->|Yes| Scope{Operation and arguments allowed?}
  Scope -->|No| Deny
  Scope -->|Yes| Budget{Reserve quota}
  Budget -->|Denied| Deny
  Budget -->|Admitted| Run[Execute fixed template]
  Run --> Check{Output and session valid?}
  Check -->|No| Deny
  Check -->|Yes| Result[Return projected data]
```

## Why This Technology Stack?

| Decision | Rationale and alternatives | Tradeoffs, security and performance | License and cost |
|---|---|---|---|
| Node.js native ESM for broker, CLI, MCP and tests | One runtime supplies OpenSSL bindings, HTTP/TLS, child processes, SQLite and a test runner. Python is viable but typically needs an additional AEAD package. Go and Rust offer compact binaries; a portable SQLite and crypto build adds packaging work. Java's runtime and build ecosystem add weight for this local utility. | Straightforward Apple Silicon install and no runtime package fetches. Synchronous SQLite serializes short writes. The event loop and garbage-collected strings limit throughput and memory erasure. | Node core is MIT with bundled third-party notices. No paid license or service. |
| Browser-native HTML, CSS and JavaScript | A task console can render from a small JSON snapshot. React, Vue and Svelte would add a build chain and more dependencies for the same local controls. | Responsive layouts, CSP-compatible rendering and no CDN calls. DOM updates and accessibility need direct maintenance. Previews can be exported into one file. | Project code under MIT. No hosted assets or subscription. |
| SQLite via node:sqlite | A local transaction is sufficient for atomic quota reservation, policy approvals and event ordering. PostgreSQL offers role-based administration but needs another daemon. | File ownership, read-only connections, authorizer callbacks and indexed usage queries. WAL improves concurrency; a single writer and local storage limit horizontal scale. Large audit histories eventually require archival. | SQLite public domain; included Node binding. |
| AES-256-GCM, HKDF-SHA256, HMAC-SHA256 and random opaque capabilities | Use the runtime's established crypto and TLS libraries. A managed KMS adds an online dependency. libsodium would be another sensible implementation with an extra native package. Stored bearer digests allow immediate revocation, which a self-contained JWT would still need server state to support. | Random 96-bit nonces and authenticated reference names detect record changes. Key possession controls recovery. Audit HMAC cannot attest an entire restored snapshot's freshness. | Standard runtime/OpenSSL components, with upstream notices. No external KMS charges. |
| Structured HTTP adapters and TLS | Fixed host, method, route and response schema replace the need for a generic MITM proxy or local CA. Local mock HTTP uses an inherited anonymous channel. | Limits agent-selected destinations and reflected output. Every new service needs an explicit adapter. Mock child startup adds latency. | Node networking and OS trust store, no proxy vendor or hosting charge. |
| Numeric WebAssembly guest; optional Podman/Docker | Capability-free Wasm can exercise enforceable isolation without kernel setup. Native per-OS sandboxes diverge across macOS and Linux. Containers can run broader workloads, with a local VM on macOS. | The verified guest has no host imports. Native plugins and editors do not inherit this property. Container tests require an installed runtime. | Built-in WebAssembly. Podman is open source. No Docker Desktop subscription is required. |
| MCP tools over stdio | The bridge runs with Node alone. Optional integration tests use official TypeScript and Python SDKs. | EnvShield maintains version negotiation, bounded messages and response validation. | JSON-RPC over stdio. No model subscription required. |
| node:test, disposable fixtures, local deployment | Unit, integration and process-level CLI tests share the runtime. | The core suite runs offline. A separate GitHub Actions job checks the quota endpoint with a temporary repository token. | Local test runner, zero recurring cost. |

[Node cryptography](https://nodejs.org/api/crypto.html) · [Node SQLite authorizer](https://nodejs.org/api/sqlite.html) · [WebAssembly security model](https://webassembly.org/docs/security/) · [Architecture decisions](docs/adr/)

## Protect an existing project

Use a trusted terminal with the agent stopped. Keep the broker installation and private state outside the repository you give to an agent.

```sh
./bin/envshield.mjs protect ./my-project --project my-project --dry-run
./bin/envshield.mjs protect ./my-project --project my-project --apply
./bin/envshield.mjs validate ./my-project/envshield.json
./bin/envshield.mjs simulate ./my-project/envshield.json --project my-project
./bin/envshield.mjs approve ./my-project/envshield.json --project my-project --revision 0
```

Review the candidate manifest before the final command. On a fresh project, revision 0 means no approved work. Future approvals use the current revision from the dashboard or doctor. Approval revokes earlier grants for the project. Compiling a suggestion or editing the project copy has no live authorization effect. If the compiler finds no supported operation, it can legitimately produce an empty grant.

Protect scans supported dotenv filenames and sensitive variable names. It recognizes simple single-line, quoted or unquoted assignments. Unsupported interpolation, escape syntax and conflicting definitions fail closed. Ignore rules and the optional hook guard filenames; the scanner is not a comprehensive secret scanner. Originals remain in place. Use a separate clean agent checkout and remove or move source plaintext only after verifying encrypted recovery. Re-running the same protect operation is supported. A mismatched output or changed existing secret stops migration. On a filesystem interruption, identical outputs can be reused on retry.

To install the optional pre-commit filename guard in a regular Git worktree, run envshield hook ./my-project --apply. Existing hooks are preserved. Worktrees with a redirected hooks directory need a manually reviewed integration. A local hook can be bypassed and is not a historical secret scanner.

## Example workflows

**Delegate a five-minute task.** Run the commands inside a trusted shell. The grant command prints a file location and a session ID. The private file contains the bearer.

```sh
./bin/envshield.mjs demo-setup
./bin/envshield.mjs grant --minutes 5 --cap 2 --ops payments.status,orders.list --out ~/.envshield/demo.session
./bin/envshield.mjs run examples/task.wasm --session ~/.envshield/demo.session
./bin/envshield.mjs audit --project demo --query operation
```

Use a fresh output name on a second grant. Keep real session files outside shared workspaces. The example places the session in the private default broker directory for the trusted local workload launcher.

**Choose a recovery scope.** Use `backup-state` for all broker projects, policies, usage and audit history. A restored copy starts in lockdown with inherited sessions revoked. The [recovery guide](docs/OPERATIONS.md#recover-all-broker-projects) covers checkpoints, key custody and cutover.

Use the existing `backup` command below to transfer one project's secret records and enabled flags. Preserve a separate protected copy of the original master key.

```sh
./bin/envshield.mjs backup ./demo.vault --project demo
./bin/envshield.mjs restore ./demo.vault --recovery-key ~/.envshield.keys/master.key
./bin/envshield.mjs restore ./demo.vault --recovery-key ~/.envshield.keys/master.key --home ~/.envshield-recovery --apply
```

The first restore checks the encrypted records without opening a destination. Use `--recovery-keychain NAME` to read the original key from Keychain for either backup format. Choose a fresh private recovery directory outside any agent-accessible checkout for real data. Check the restored inventory, review a manifest and authorize a new session. Conflicting existing values abort the whole restoration.

**Emergency response.** Lockdown blocks admissions across projects and revokes sessions. Disable a particular reference, review the timeline, rotate the real credential at its issuer and update the broker with an owner-only input file. Resume permits new grants. Old sessions stay revoked. In-flight requests may already have reached their service.

## CLI reference

| Commands | Purpose |
|---|---|
| init, scan, protect, hook, demo-setup | Project registration, discovery, migration, Git guard, synthetic service setup |
| list, add, rotate, disable, enable, delete | Credential lifecycle. Add and rotate take a private input file, delete requires --confirm |
| keychain-enroll NAME --input FILE | Copy a private 32-byte master key into a new macOS Keychain entry. Select it with `--keychain NAME`. |
| backup, restore | Export and import encrypted credentials for one project |
| checkpoint, check-checkpoint, init-checkpoint-log | Save or verify one signed audit checkpoint, or start an automatic log for an existing store. Choose the log with `--checkpoint-log FILE`. |
| export-checkpoint | Send one signed checkpoint to the separate custodian over a trusted pipe. Check it on startup and recovery with `--retained-dir DIR`. |
| check-retention | [Check both checkpoint positions](docs/OPERATIONS.md#separate-account-retention) without advancing either. Missing, stale or invalid custody fails the check. |
| checkpoint-receipt, check-receipt | [Keep a code on paper](docs/OPERATIONS.md#keep-a-checkpoint-on-paper) and check the signed audit history through that event. |
| backup-state, restore-state | Back up the broker database and verify or restore a locked copy in a fresh directory |
| check-recovery FILE | [Compare an encrypted backup with the live broker](docs/OPERATIONS.md#compare-a-backup-with-the-current-broker) and rehearse a locked restore. Requires a current custodian checkpoint by default. |
| policy, compile, validate, simulate, approve | Export trusted policy, suggest, validate, compare trace and install approved revision |
| grant, revoke, lockdown, resume | Create scoped tasks, terminate sessions and control global admission |
| request, mcp, run, container | Loopback calls, stdio MCP, isolated numeric guest and optional offline native image |
| dashboard, snapshot, audit, canary, score, doctor | Administration, exports, detection and explainable health checks |
| demo, verify, attack-test | Free task demonstration and repeatable defensive contract suite |

Run envshield --help for exact flags. Use --out FILE for no-clobber JSON exports where supported. The broker never offers a plaintext export command.

## Evidence, performance and limitations

- [Delivery validation](docs/VALIDATION.md) summarizes the executed CLI, HTTP and dashboard tests. [Security verification](reports/SECURITY-VERIFICATION.md) includes each procedure, expected outcome, observed result and remaining limitation. [Machine-readable results](reports/verification.json) can be downloaded from the live verification lab after a run.
- [Benchmark results](reports/benchmark.json) record 20 measured calls per operation after one warm-up on the delivery host. Fresh child-process startup dominates local payment and database latency. This is a serial synthetic benchmark, not a production throughput estimate.
- [GitHub Actions](https://github.com/ujjawal-bansal/EnvShield/actions/workflows/verify.yml) runs the native loopback broker on macOS and Ubuntu. The macOS job exercises the launcher from a different working directory. Ubuntu also runs a Docker task and checks sign-in, all 13 dashboard views and sign-out in Chrome at desktop and mobile widths.
- The heuristic score awards points for authenticated active vault records, private files, explicit policy approval, finite quotas, audit integrity, passing local checks, a clean registered dotenv scan and a Git exclusion check. Session isolation needs independent deployment evidence and receives no automatic points. Each deduction and its weight appear in the dashboard. The score is a configuration aid.
- Upstream status enums and bounded results reduce exposure. Malicious upstreams can still encode information through valid outputs, timing and failures. JSON strings and runtime buffers cannot be reliably erased. An administrator or compromised host can recover secrets. See [the threat model](docs/THREAT-MODEL.md) before handling real credentials.
- Run locally under a dedicated POSIX account and keep private state off synced drives and outside source control. The API is a loopback service. Internet exposure, distributed brokers, unmanaged multi-tenant use, Windows ACL handling and production key custody require additional work.

## Documentation and development

[API and database schema](docs/API.md) · [MCP and agent setup](docs/INTEGRATIONS.md) · [Threat model](docs/THREAT-MODEL.md) · [Security reporting](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

```text
bin/        Administrator CLI and agent entry points
src/        Vault, policies, broker, adapters, audit, server and verification
native/     Optional macOS Keychain module
web/        Local dashboard assets
isolation/  Optional native-container agent
examples/   Portable policy and readable/compiled WebAssembly task
test/       Unit, CLI and HTTP regressions
integration/ Native broker, Mac launcher, browser and container checks
scripts/    Benchmark, recording builder and optional Git hook
docs/       Architecture decisions, integration instructions and trust model
reports/    Executed verification, benchmark and offline console
```

**Next development milestones** are native container boundary tests, interactive editor checks and additional reviewed service adapters. The current release does not require any of them to complete its included offline demonstration.

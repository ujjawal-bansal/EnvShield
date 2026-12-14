# Delivery validation

## Continuous integration

Each push to `main` and each pull request targeting `main` runs the regression suite and native broker tests. Pushes to `main` also exercise the GitHub quota operation against the live API. [All seven jobs passed on 13 December 2026](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49072498764) at commit `ea30534`.

| Environment | Observed result |
|---|---|
| [Ubuntu, MySQL](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49072498764/job/150949061975) | A disposable server denied the reader access to the patient column. The empty view returned zeros. With two waiting entries and one served entry, the SDK returned two and 15 minutes. The test checked quota exhaustion, revocation and audit integrity. |
| Razorpay HTTPS fixture | A private service checked the path, method, host and synthetic Basic auth. The client rejected an unrelated certificate and discarded customer details. No merchant API was contacted. |
| [Linux, two OS accounts](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49026892703/job/150801425744) | A disposable container with networking disabled used two UIDs and one read group. The broker could neither write nor remove retained files. The custodian could access neither database nor master key. A current snapshot restored locked. Replacing the database and local log with a matching older pair blocked startup before ticket creation and blocked stale recovery. The test filesystem was temporary. |
| [Python cross-check on macOS](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49026892703/job/150801425741) and both Ubuntu jobs | A separate implementation recomputed key binding, policy authentication, all five event signatures, the audit tail, five automatic log entries and a manual checkpoint. The broker's export matched the signed file. |
| Ubuntu 24.04, Node 24.10.0 and 26.x, plus macOS on Node 26.x | Opened a loopback listener, signed in with a test ticket, looked up a payment and listed orders over five MCP revisions. The CLI and MCP calls consumed the same six-request allowance. The test checked revocation and ticket cleanup at shutdown. |
| [Official MCP SDK clients](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49024959515/job/150795216744) | TypeScript SDK 1.32.2, TypeScript client 2.5.0 and Python MCP 1.30.0 passed against disposable brokers. Discovery matched each grant. Each client exhausted one request, then lost discovery and tool access when its grant was revoked. |
| macOS | Started the executable launcher from a different working directory, initialized a fresh project and reopened both saved projects after restart. |
| [Hosted macOS Keychain](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49024959515/job/150795217052) | Compiled the native module, enrolled a random test key and reopened the store in a separate process. Duplicate enrollment and missing entries were rejected. The broker published automatic checkpoints and validated an offline recovery key held separately from the log. Both recovery formats worked after the test removed the source file. A project preview and a missing recovery entry left the destination untouched. |
| Ubuntu, Chrome | Recovered from an invalid ticket, navigated all 13 views at 1280 and 390 pixels with no page-level horizontal overflow, checked the checkpoint counters in Settings and signed out. These checks use browser viewports on a desktop runner. |
| Ubuntu, Docker | Built the demo image and completed the payment and order operations over the container relay. This exercises the functional path. Runtime isolation still needs review on the deployment host. |
| [Live GitHub quota](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49024959515/job/150795217134) | The broker used the temporary Actions token in a disposable store. The CLI ran with an empty environment and a one-request grant. It received only `limit`, `remaining` and `resetAt`. The test verified the audit chain, one completed operation, quota exhaustion and revocation. |

## Checks on 14 December 2026

[All seven CI jobs passed](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49235206088) for `bc72598`. The following checks used synthetic data.

| Procedure | Observed outcome |
|---|---|
| Mac regression and host suites | All 68 regression tests and four host tests passed. The independent Python implementation recomputed the checkpoint tag used by the paper code. |
| GitHub installation | A fresh project installed the public source archive by full commit ID. A second directory used the lockfile for an offline install. The SDK loaded, both demo calls completed, an out-of-policy call was blocked, 28 verification checks passed and the installed CLI verified its own new receipt. |
| Manual checkpoint check | The saved Mac demo verified event 19 with a hidden prompt. Its log was unchanged. A separate fixture rejected rollback of both local files, a different history at the same sequence number and another store. A paper copy still requires independent custody. |
| Local recovery | A temporary restore of the 12 December snapshot matched the broker at event 19 and opened locked with inherited sessions revoked. The running store was left unchanged. |

## Local checks on 12–13 December 2026

These checks used synthetic data on macOS arm64 with Node 26.13.1. The live dashboard ran on loopback with its own private demo store.

| Procedure | Observed outcome |
|---|---|
| npm run demo | Import-free guest returned the status of payment 1 and two order rows. An out-of-scope GitHub identity request was refused before network access. The task session was revoked. |
| node --test integration/mysql.test.mjs | Passed in a normal macOS Terminal on 13 December at `7fd0161` with Homebrew MySQL 26.10.0 and mysql2 3.26.6. The same socket-only test covered the view restriction, aggregates, quota, revocation and audit. In the restricted development shell, mysqld still exited with signal 11 during initialization. No existing database was used. |
| npm test | All 65 tests passed, including connector permissions, response filtering, the Test Mode check with synthetic credentials, local rehearsal, missing and lagging checkpoints, changed project data and Apple check status. The local suite used a simulated Keychain for missing, locked, malformed and mismatched keys. |
| npm run release:check | A clean archive installed offline in a fresh project. The installed CLI included the pre-commit hook and refused to replace it. The npm publish dry run reported the same package integrity. The registry received no release. |
| Optional MySQL dependency review | npm audit reported zero known advisories for the 11 packages in the test driver's resolved dependency tree. A CycloneDX inventory was generated for that tree. The scope excludes the application code and host configuration. |
| check-recovery | A local backup matched all nine tables at audit event 19. The same command without local-only mode refused missing separate custody. The [Linux drill](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49068705233/job/150936986660) rejected a stale retained event and then passed after capture. A [hosted Mac](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49068705233/job/150936986823) also rehearsed with a synthetic Keychain entry. |
| Automatic checkpoints | Six CLI writers advanced one ordered log. An older database failed before the dashboard could issue a ticket. Modified, replaced and truncated logs were rejected. The storage outage test blocked grants and confirmed emergency lockdown still revoked active sessions. |
| backup-state and restore-state | Two projects were copied from a live database with committed WAL changes. The restored broker preserved the policy revisions, daily usage and signed history, cleared old workspace registrations, and started locked. Old sessions stayed revoked after resume. Wrong keys, modified or truncated archives, a newer checkpoint and existing targets were rejected. |
| npm run test:host | Four tests passed. A fresh app installed the packed build offline and ran init, preview, import, approval, grant, SDK import and MCP configuration. The Mac dashboard launcher handled first use and restart. The Apple launcher resolved a symlink from Downloads and refused a detached copy with no terminal attached, including a partial project with a stray script. CLI and MCP requests shared one quota across five MCP protocol versions. |
| npm run test:mcp-clients | Three local SDK clients passed. The TypeScript v2 client negotiated per-request discovery, and the Python client negotiated `2025-11-25`. The tests used Python 3.13 and isolated temporary package directories. |
| Dashboard sign-in | The local state endpoint returned HTTP 403 without a ticket and HTTP 200 with the current ticket. The initial demo reported two allowed requests, one denial and no active grants. |
| npm run verify | All 28 checks passed, including a full database rollback and rejection of unexpected fields in structured MCP results. See the [verification report](../reports/SECURITY-VERIFICATION.md) and [machine-readable results](../reports/verification.json). |
| node scripts/record-demo.mjs | Created a self-contained HTML console from a synthetic broker trace. The trace records 31 admitted requests along with policy and budget denials. |

## Interactive and Swift MCP checks

An interactive Codex session exchanged JSON-RPC messages with the CLI over stdio on 12 December 2026. The bridge had an empty environment and a two-request grant. It listed four session helpers, `payment_status` and `list_orders`. The permission check for GitHub quota returned false.

Payment 1 returned `paid`. The first two orders returned `paid` and `pending`. A third lookup returned `session_quota`. After revocation, discovery returned `-32001` and the status call returned `session_revoked`. The audit chain verified. This exercise used the CLI directly. It did not configure an editor.

### Apple Foundation Models

The interactive check passed again on the 0.3.0 broker with the updated tool catalog. Its synthetic grant still exposed just the two intended lookups and four helpers. This check does not exercise MySQL or a merchant account.

On 13 December 2026, the [interactive launcher](INTEGRATIONS.md#apple-foundation-models-on-mac) passed in a local Terminal session on Apple silicon running macOS 27.2.1. The on-device model selected both tools against a disposable synthetic store. The broker checked the actual requests and responses.

| Model-selected call | Verified result |
|---|---|
| `payment_status` with `id=1` | Payment 1 was paid. |
| `list_orders` with `limit=2` | Order 1 was paid and order 2 was pending. |

The two requests exhausted the grant. The broker refused access after revocation and verified the audit history. The local check record and the authenticated dashboard both reported `passed` for this build. This documents one successful run on this Mac. Earlier automated runs reported Apple Model Manager error 1008 during generation.

The separate `npm run test:swift` check also passed locally and in [macOS CI](https://github.com/ujjawal-bansal/EnvShield/actions/runs/49070511446/job/150942744527). It supplies fixed arguments, checks both MCP result formats and leaves the live result unchanged.

## Earlier release checks

The original v0.2.0 validation also included these checks. [The 11 December CI run](https://github.com/ujjawal-bansal/EnvShield/actions/runs/48722730298) covered the host, Chrome and Docker jobs before the live quota check was added.

| Procedure | Observed outcome |
|---|---|
| node scripts/check-ui.cjs with optional jsdom 26.1.0 | All 13 recorded views rendered in the DOM harness. Timeline filtering, color theme and mobile menu state worked. Live sign-in, policy inference, shadow comparison, grant and lockdown operated through the actual HTTP handler. |
| Original v0.1.0 archive → v0.2 upgrade-copy | A disposable store created by the shipped v0.1 CLI migrated successfully. The original database bytes were preserved. The copy retained usage history, revoked inherited sessions and completed the synthetic agent task. |
| npm run bench | Recorded 20 serial samples per operation after warm-up. See reports/benchmark.json. |
| Claude Code 2.1.326 | Connected to the v0.2 stdio server using a disposable configuration. |

## Remaining limits

The live provider check covers GitHub's `GET /rate_limit`. The identity operation (`GET /user`) was tested with a local TLS fixture. A real Razorpay Test Mode payment lookup, an interactive model-driven editor task, isolation and durable separate retention on the target deployment host, and an [independent security review](SECURITY-REVIEW.md) remain outstanding.

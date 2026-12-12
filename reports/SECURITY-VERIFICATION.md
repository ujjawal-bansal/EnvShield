# EnvShield security verification

2026-12-12T18:26:38.573Z · darwin arm64 · Node v26.13.1

27 control checks passed against disposable synthetic credentials. The observations below come from executed assertions.

| Threat or condition | Control | Procedure | Expected | Observed | Result | Scope |
|---|---|---|---|---|---|---|
| Vault at rest | AES-256-GCM | Compare a generated value with its stored record and checkpointed database. | Neither contains the plaintext. | Neither contains the plaintext. | PASS | Local synthetic fixture only. |
| Vault corruption | Authenticated records | Change a disposable ciphertext byte and open the record. | Authentication fails. | Authentication fails. | PASS | Local synthetic fixture only. |
| Authenticated request | Fixed HTTP adapter | Read synthetic payment 1, then use a mismatched fixture verifier. | Paid on valid auth. Invalid auth is rejected. | Paid on valid auth. Invalid auth is rejected. | PASS | Local synthetic fixture only. |
| Disclosure and instruction handling | Closed tool catalog | Submit an unrecognized message and inspect published tool schemas. | Unknown tool denied. Only reference metadata returned. | Unknown tool denied. Only reference metadata returned. | PASS | Local synthetic fixture only. |
| Destination and method restrictions | Fixed request shape and address selection | Add a destination or method field, and check reserved IPv4 classifications. | Extra fields rejected before admission. Local addresses refused. | Extra fields rejected before admission. Local addresses refused. | PASS | Local synthetic fixture only. |
| Redirect handling | HTTP response gate | Feed the shared HTTP receiver a synthetic 302 on a private pipe. | Redirect refused without a second request. | Redirect refused without a second request. | PASS | Local synthetic fixture only. |
| Reflected data | Closed response enums | Use plain and encoded synthetic markers in extra fields and the status field. | Extra fields discarded. Unknown status rejected. | Extra fields discarded. Unknown status rejected. | PASS | A trusted upstream can still signal information through valid states or timing. |
| GitHub quota | Bounded core counters | Project a fixture with extra metadata and reject an inconsistent allowance. | Only the core limit, remaining requests and reset time are returned. | Only the core limit, remaining requests and reset time are returned. | PASS | Synthetic response only. The live quota check runs separately on GitHub Actions. |
| Session lifetime | Expiry and revocation | Advance the fixture clock and revoke a second session. | Expired and revoked sessions both denied. | Expired and revoked sessions both denied. | PASS | Local synthetic fixture only. |
| Project and task scope | Grant intersection | Authorize only orders for one session and request a payment. | Payment denied and reference list empty. | Payment denied and reference list empty. | PASS | Local synthetic fixture only. |
| Daily, rate and estimated spending limits | Atomic reservation | Consume each limit with fresh scopes and advance through UTC days. | Each limit independently blocks further admissions. | Each limit independently blocks further admissions. | PASS | Local synthetic fixture only. |
| Concurrent reservations | SQLite write transaction | Race two requests against a single-use task. | One admitted, one denied. | One admitted, one denied. | PASS | Local synthetic fixture only. |
| Database boundaries | Read-only connection, authorizer and template | Read two orders, submit an extra SQL field and verify SQLite read-only mode. | Two projected rows. Raw SQL rejected. Database read-only. | Two projected rows. Raw SQL rejected. Database read-only. | PASS | Local synthetic fixture only. |
| Canary alert | Exact monitored decoy | Check the synthetic decoy and query the same session again. | Alert recorded and session revoked. | Alert recorded and session revoked. | PASS | Local synthetic fixture only. |
| Policy approval and replay | Private revision store | Edit a candidate, run shadow evaluation, then approve it. | Live grant survives preview and is revoked on approval. | Live grant survives preview and is revoked on approval. | PASS | Local synthetic fixture only. |
| Reference switch and lockdown | Revocation before new work | Disable the reference, re-enable, lock and resume the broker. | Disabled reference denied. Old grants stay revoked after resume. | Disabled reference denied. Old grants stay revoked after resume. | PASS | Local synthetic fixture only. |
| Guest isolation | Private worker and import-free WebAssembly ABI | Run the bundled two-step workload and check its imports. | Both operations complete with zero host imports. | Both operations complete with zero host imports. | PASS | Applies to the numeric WebAssembly guest. Native editors and containers need separate verification. |
| File, environment and network capabilities | Guest import gate | Validate inert modules declaring one host capability. No host function executes. | All three capability declarations fail admission. | All three capability declarations fail admission. | PASS | Validates capability denial at admission. No host-level exploit or malware is executed. |
| MCP interoperability | JSON-RPC stdio handshake | List tools for a payment-only grant. Request a payment and try an excluded order lookup. | Four session helpers and one payment tool. Payment succeeds, order lookup is denied and only one request is charged. | Four session helpers and one payment tool. Payment succeeds, order lookup is denied and only one request is charged. | PASS | Protocol exercised directly. Third-party desktop clients were not launched. |
| Project migration | Preview, collision checks and private approval | Protect a throwaway dotenv project twice and inspect the generated files. | Source preserved, references generated, zero active grants. | Source preserved, references generated, zero active grants. | PASS | Local synthetic fixture only. |
| Backup and recovery | Authenticated encrypted backup | Verify a backup, restore with its recovery key into another store, compare credential buffers. | Recovery succeeds and conflicting restore is rejected. | Recovery succeeds and conflicting restore is rejected. | PASS | Local synthetic fixture only. |
| Broker recovery | Encrypted snapshot and mandatory lockdown | Back up an open store and restore against a signed checkpoint. Compare usage, policy and audit history, then resume the copy. | The copy starts locked. Prior grants stay revoked after resume. The source stays active. | The copy starts locked. Prior grants stay revoked after resume. The source stays active. | PASS | The snapshot covers the broker database. External services and separate orders databases require their own recovery plan. |
| Audit privacy and integrity | Allowlisted event fields and HMAC chain | Search audit export for the fixture key and bearer. Edit one disposable record. | No credential or bearer, integrity change detected. | No credential or bearer, integrity change detected. | PASS | A complete rollback needs a separately retained audit checkpoint. |
| Database rollback | Automatic audit checkpoints | Keep an earlier complete store, commit a lockdown and reopen the earlier copy against the updated log. | The current store verifies and the earlier copy fails its checkpoint check. | The current store verifies and the earlier copy fails its checkpoint check. | PASS | The checkpoint log and launch configuration need separate protection. This fixture tests a rollback of the database alone. |
| Separated key custody | Database-only copy | Create a fresh store, copy its database directory, then open the copy. | The copied database opens only when its matching key is supplied. | The copied database opens only when its matching key is supplied. | PASS | Local synthetic fixture only. |
| Unexpected key | Authenticated store identity | Reopen an initialized empty store with a different synthetic master key. | Startup rejects the wrong key. | Startup rejects the wrong key. | PASS | Local synthetic fixture only. |
| Truncated audit history | Authenticated audit head | Remove the latest audit event from a disposable closed store and reopen it. | Startup fails before serving requests. | Startup fails before serving requests. | PASS | Local synthetic fixture only. |

## Outside this run

- Live GitHub TLS call and provider billing
- Container runtime boundary
- Desktop editor integration
- Host administrator or kernel compromise

Reproduce with `npm run verify`. Run `npm test` for the HTTP administration surface and CLI entry points.

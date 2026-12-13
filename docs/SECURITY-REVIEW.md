# Independent review brief

**Status on 13 December 2026** — Awaiting an external reviewer. Maintainers ran the checks below on synthetic state. No reviewer has issued an assessment or approved a production deployment.

## Prepare a review copy

Run `npm run release:check` from a trusted, clean Git checkout with Node 24.10 or later, npm and tar. The script archives the current commit into a temporary directory. It removes the private flag only in the staging copy, checks the package file list, installs that exact tarball offline in a fresh project and compares the archive integrity with an offline npm publish dry run. The command uses no npm login and uploads nothing.

Each successful run prints a fresh directory under `build/` containing four files.

| File | Review purpose |
|---|---|
| `EnvShield-…-source.tar.gz` | Committed source, tests, CI workflow and threat model under `source/`. No working directory changes or Git history. |
| `envshield-local-…tgz` | The tested npm install candidate. Its manifest excludes development commands and allows publication. |
| `review.json` | Commit URL, runtime versions, packaged paths, optional peer dependency and npm integrity. |
| `SHA256SUMS` | Digests for the other three files. Run `shasum -a 256 -c SHA256SUMS` inside the directory on macOS or `sha256sum -c SHA256SUMS` on Linux. |

Confirm the source commit independently against the intended repository. Anyone able to replace the files can replace their checksum list too. For a Git checkout use the commands below. For the archive, extract the source into a fresh directory, check the commit against `review.json` and run the Node and Python tests from `source/`. Use the [Actions history](https://github.com/ujjawal-bansal/EnvShield/actions/workflows/verify.yml) for the matching commit. Check registry ownership, authorization and review status separately before any distribution decision.

## What to review

The candidate is a supervised single-host credential broker with a loopback administration UI. Review the source at the exact commit proposed for deployment and the actual host configuration. Record the commit, OS, runtime, key provider, agent boundary, included adapters and checkpoint destination in the review. The [threat model](THREAT-MODEL.md) describes who can read or change each type of data.

Use a clean checkout and new disposable accounts. Start without provider credentials. The tests create their own fixtures. Avoid copies of real databases, archives, grants, tickets and keys. A successful test run covers only the exercised behavior.

```sh
git status --porcelain
git rev-parse HEAD
node --version
npm test
npm run test:host
python3 -I integration/check_audit.py
```

The [Python check](../integration/check_audit.py) builds a fresh store through the CLI. It independently derives the audit key and recomputes the key binding, policy tag, audit chain, authenticated tail and both checkpoint formats. It checks revocation and looks for the fixture key and bearer in the database and checkpoint outputs. It cannot establish that a published log was retained by a different administrator. The same development team wrote both implementations.

### Optional MySQL dependency review

The integration runner installs the driver from [its own lockfile](../integration/mysql-driver/package-lock.json). The review manifest records the SHA-256 digest of this lockfile. Reproduce the dependency inventory from a clean source copy with the following commands. The audit contacts the npm registry. A consuming application should check its own lockfile because its resolved dependency versions can differ.

```sh
cd integration/mysql-driver
npm ci --ignore-scripts --no-audit --no-fund
npm audit --ignore-scripts --audit-level=high
npm sbom --package-lock-only --sbom-format cyclonedx > mysql-driver.cdx.json
```

## Review questions and evidence

| Question | Starting points | Evidence requested |
|---|---|---|
| Can a client use authority beyond its grant? | [Dispatcher](../src/broker.mjs), [policy](../src/policy.mjs), [MCP tests](../test/mcp.test.mjs) | Evaluate scope, policy refresh, expiry, revocation during ongoing work, quota races and denial handling. |
| What passes from provider to client or log? | [Adapters](../src/gateway.mjs), [tool results](../src/mcp-results.mjs), [HTTP server](../src/server.mjs) | Inspect the projected fields, error paths, ticket lifecycle and data retained by the actual editor. |
| Who controls the master key and recovery material? | [Key custody](../src/custody.mjs), [Keychain](../native/keychain.m), [recovery](../src/state-backup.mjs) | Record owner identities, read permissions, recovery rehearsal and access to old copies. |
| Would a rollback of all broker-owned files be detected? | [Checkpoint log](../src/checkpoint-log.mjs), [retention](../src/retention.mjs), [two-account drill](../integration/retention.test.mjs) | Verify custody and launcher configuration outside broker control. Record the newest retained event and the maximum time between transfers. |
| What happens on publication or disk failure? | [Transactions](../src/store.mjs), [outage tests](../test/checkpoint-log.test.mjs) | Confirm how operators identify committed changes, handle pending calls and use emergency lockdown. |
| Can a native agent access the broker account? | [Isolation guide](INTEGRATIONS.md), [deployment guide](OPERATIONS.md) | Record actual account boundaries, mounts, process visibility and network policy. The same-account Apple example uses synthetic data only. |

## Evidence and decision

Request a [current recovery comparison](OPERATIONS.md#compare-a-backup-with-the-current-broker) from the target installation. Check the report scope, source revision and capture time. Repeat it using a disposable copy with separate accounts. A local-only rehearsal leaves independent retention unverified.

Use the [validation ledger](VALIDATION.md) and [CI runs](https://github.com/ujjawal-bansal/EnvShield/actions/workflows/verify.yml) to reproduce the exact candidate. Review changes since any earlier assessment. Run the [two-account drill](OPERATIONS.md#separate-account-retention) and repeat a recovery exercise on the target deployment's disposable infrastructure.

Return a dated report with reviewer identity, independence and scope, commit hash, tested configuration, exclusions, findings ranked by impact, remediation owners and retest evidence. Use the [private reporting process](../SECURITY.md) for sensitive findings. The operator should document accepted risks and the final deployment decision separately. Do not attach live credentials or private checkpoint files.

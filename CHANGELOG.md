# Changelog

## Unreleased

- Added private paper checkpoint codes for manual rollback checks. The verifier accepts a hidden prompt or an owner-only file and reports how many later events are outside the saved prefix.
- Added an offline release rehearsal, source archive and package checksums for reviewers. The installed CLI now includes its Git hook.
- Added an interactive Test Mode check for one existing Razorpay payment and a checkpoint monitor that fails when separate retention is absent or behind.

- Added a local npm distribution, a backend client with TypeScript declarations, current-directory setup and MCP configuration generation.
- Added a read-only MySQL queue summary and Razorpay payment status lookup. The dashboard can narrow a grant to one operation. Dashboard grants now default to at most five minutes and two requests.
- Init uses the folder name for an explicit directory or a project with package.json or .env. Pass --project demo to keep the earlier name in those folders.
- A detached Verify-Apple.command now asks for the complete EnvShield folder in Terminal before running Node. A shortcut to the original launcher works from any directory.
- Added `check-recovery` to compare all nine broker tables with an encrypted backup and verify a temporary locked restore. The default check requires a matching separately retained event.
- Integrations now shows the latest live Apple model check recorded by the Finder launcher. Fixed-input Swift tests cannot mark the live model as verified.
- Added separate-account checkpoint retention, a signed export pipe, and independent event counts in Settings. A Linux CI drill checks startup and recovery after a rollback of both local files.
- Added a Python check that recomputes audit and checkpoint signatures on disposable records using the standard library.
- Added the Verify-Apple.command launcher and separate failure reports for model availability, model generation and MCP calls. The Swift demo verifies both response formats and checks denial after revocation.
- Added MCP `2026-07-28` discovery and per-request version negotiation while retaining the four earlier stdio revisions.
- Added structured results for compatible clients and closed output schemas for the original eight tools. Unexpected fields now fail validation before either result format is sent.
- Added integration tests with both TypeScript SDK generations and the Python MCP client, including revocation on a live connection.
- Added an optional automatic checkpoint log with startup verification and rollback checks during broker recovery. Settings now shows the latest checkpoint and audit event.
- Added a whole-database rollback exercise to the verification lab and refreshed the offline demo.
- Added optional macOS Keychain storage for broker startup and both recovery formats. The default file provider remains available on macOS and Linux.
- Fixed project restore previews creating a database and key file. A missing or incorrect archive key now stops the import before opening the destination.
- Added encrypted broker snapshots with `backup-state` and a verification-first `restore-state` command. Recovered brokers retain usage and policy history and start locked with all inherited sessions revoked.
- Added a recovery check in the verification lab and a restore event in every project's timeline.
- Scoped MCP tool discovery to the current grant. Revoked and expired sessions can no longer list tools.
- Added a Swift MCP example with separate commands for fixed-input checks and optional Apple on-device tool selection.
- Updated the verification report to check payment-only discovery, blocked order access and quota accounting.
- Added `github_rate_limit` to the CLI and MCP. Administrators can approve it independently of GitHub identity access. The response contains only the core REST limit, remaining requests and reset time.
- Added a live GitHub quota check on pushes to `main` using a temporary Actions token and a one-request grant.
- Updated the offline dashboard and verification report for all eight tools.

## 0.2.0 · 2026-12-10

- Separated key storage, explicit externally provisioned binary keys and mandatory startup integrity verification.
- Added copy-based schema upgrades, policy authentication, an authenticated audit head and external audit checkpoint verification.
- Added bounded concurrent agent requests, a DNS deadline and offline TLS identity verification tests.
- Added a side-by-side Mac launcher and native deployment smoke tests.

## 0.1.0 · 2026-12-09

- Initial offline-capable local broker, encrypted vault and scoped sessions.
- Shipped mock payment HTTP, read-only synthetic orders and an optional GitHub identity adapter.
- Added a verified numeric Wasm task, MCP stdio bridge and experimental native-container relay.
- Added project protection, approved policy revisions, replay, quota controls, canary monitoring, health scoring and lockdown.
- Added the local dashboard, recorded demo, disposable verification suite, CLI/HTTP regression tests and a reproducible benchmark.

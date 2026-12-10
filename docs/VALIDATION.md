# Delivery validation

The following procedures were executed locally with synthetic inputs and disposable state on macOS arm64, using Node 26.13.1.

| Procedure | Observed outcome |
|---|---|
| npm run demo | Import-free guest returned the status of payment 1 and two order rows. An out-of-scope GitHub identity request was refused before network access. The task session was revoked. |
| npm test | All 21 test entries passed. Coverage includes defensive contracts, manifest validation, dotenv collision handling, the CLI, HTTP access separation, admin policy approval and budget shadow replay. |
| npm run verify | 24 checks passed. Procedures, controls and limitations are recorded in reports/SECURITY-VERIFICATION.md and reports/verification.json. |
| node scripts/record-demo.mjs | Created a self-contained HTML console from an actual synthetic broker trace. Thirty-one requests were admitted; the trace also records policy and budget denials. |
| node scripts/check-ui.cjs with optional jsdom 26.1.0 | All 13 recorded views rendered in the DOM harness. Timeline filtering, color theme and mobile menu state worked. Live sign-in, policy inference, shadow comparison, grant and lockdown operated through the actual HTTP handler. |
| Original v0.1.0 archive → v0.2 upgrade-copy | A disposable store created by the shipped v0.1 CLI migrated successfully. The original database bytes were preserved. The copy retained usage history, revoked inherited sessions and completed the synthetic agent task. |
| npm run bench | Recorded 20 serial samples per operation after warm-up. See reports/benchmark.json. |

Inbound TCP and filesystem-socket listeners were denied by the execution host. HTTP tests connected the Node HTTP client and the production server handler through inherited private streams. Chromium startup was also denied by the host. Pixel layout, a physical browser session, live external GitHub access, native container isolation and full editor workflows remain unverified. Installed Claude Code 2.1.326 successfully connected to the v0.2 stdio server in a disposable local configuration. The GitHub adapter was separately tested over a local TLS stream, including hostname validation and closed response projection. The initialization-era MCP handshake and tool call were tested against the local broker. No real credentials or paid calls were involved.

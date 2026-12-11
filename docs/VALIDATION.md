# Delivery validation

## Continuous integration

Each push to main and each pull request targeting main runs the regression suite and native broker tests. The following checks passed on 11 December 2026 using temporary state and synthetic data. [Run 48722730298](https://github.com/ujjawal-bansal/EnvShield/actions/runs/48722730298)

| Environment | Observed result |
|---|---|
| Ubuntu 24.04, Node 24.10.0 and 26.x, plus macOS on Node 26.x | Opened a loopback listener, signed in with a test ticket, looked up a payment and listed orders over four MCP revisions. The CLI and MCP calls consumed the same five-request allowance. The test checked revocation and ticket cleanup at shutdown. |
| macOS | Started the executable launcher from a different working directory, initialized a fresh project and reopened both saved projects after restart. |
| Ubuntu, Chrome | Recovered from an invalid ticket, navigated all 13 views at 1280 and 390 pixels with no page-level horizontal overflow, then signed out. These checks use browser viewports on a desktop runner. |
| Ubuntu, Docker | Built the demo image and completed the payment and order operations over the container relay. This exercises the functional path. Runtime isolation still needs review on the deployment host. |

## Original local release checks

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

The local execution host blocked TCP listeners and Chromium startup. Local HTTP tests used inherited private streams. Installed Claude Code 2.1.326 connected to the v0.2 stdio server in a disposable configuration. The GitHub adapter used a local TLS fixture for hostname validation and response filtering. Live provider requests, model-driven editor workflows and deployment-specific isolation remain unverified.

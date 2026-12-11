# Contributing

Install Node 24.10+ on macOS or Linux. No npm install step is required. Use a fresh private ENVSHIELD_HOME outside the repository when testing manually.

Run npm test, npm run verify and npm run demo. Use npm run bench to inspect serial latency. Run node scripts/record-demo.mjs to rebuild the recorded dashboard and security report from disposable synthetic state. The recorder rewrites the generated files under reports.

New adapters need a fixed operation ID, a trusted destination, a named reference binding, strict inputs, bounded projected outputs and independent negative tests. Document resource costs and the effect of retries. Policy proposals must remain separate from approval. Never add sample real credentials or generic secret-reading endpoints.

Use synthetic fixtures in all contributions. Add targeted regressions for auth changes, concurrent reservations, migrations, vault compatibility and output projection. Include evidence for each security claim. Describe untested clients and platforms explicitly.

## Optional dashboard checks

The shipped core tests have no package dependencies. To repeat the additional DOM interaction check, install jsdom 26.1.0 in a separate development tools directory, set ENVSHIELD_JSDOM to the absolute path of that directory's node_modules/jsdom, and run node scripts/check-ui.cjs. The check drives live HTTP handlers on private streams and the recorded console. It exercises UI behavior without measuring a real browser's layout.

For the live browser check, use a host with Chrome and loopback access. Install playwright-core 1.66.0 in a separate tools directory, point NODE_PATH at its node_modules folder and run `node --test integration/browser.test.cjs`. The test creates a temporary broker and exercises the sign-in form, navigation and sign-out. The [workflow](.github/workflows/verify.yml) shows both checks.

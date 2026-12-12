// Build the portable read-only console and evidence from a disposable synthetic workspace.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Store } from "../src/store.mjs";
import { initCheckpointLog } from "../src/checkpoint-log.mjs";
import { verify, sampleGuest } from "../src/verify.mjs";
import { seedOrders } from "../src/gateway.mjs";
import { snapshot } from "../src/overview.mjs";
import { dispatch } from "../src/broker.mjs";
import { runGuest } from "../src/wasm.mjs";
const base = fileURLToPath(new URL("../", import.meta.url)),
  out = path.join(base, "reports");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "es-record-"));
const end = Date.now();
let now = end - 55 * 60000;
const home = path.join(tmp, "state");
const checkpointLog = path.join(tmp, "demo.checkpoints.jsonl");
const initial = new Store(home);
try {
  initCheckpointLog(initial, checkpointLog);
} finally {
  initial.close();
}
const st = new Store(home, { clock: () => now, checkpointLog });
try {
  st.demoProject("demo");
  seedOrders(st, "demo");
  const r = await verify();
  const failures = r.checks.filter((check) => check.status !== "PASS");
  if (failures.length) {
    const names = failures.map((check) => check.category + " (" + check.control + ")");
    throw Error("Verification failed for " + names.join(", "));
  }
  fs.writeFileSync(
    path.join(out, "verification.json"),
    JSON.stringify(r, null, 2) + "\n",
  );
  const scrub = (s) => String(s).replaceAll("|", "\\|").replaceAll("\n", " ");
  const rows = r.checks.map((c) =>
    [
      c.category,
      c.control,
      c.procedure,
      c.expected,
      c.actual,
      c.status,
      c.limitation,
    ]
      .map(scrub)
      .join(" | "),
  );
  fs.writeFileSync(
    path.join(out, "SECURITY-VERIFICATION.md"),
    [
      "# EnvShield security verification",
      "",
      r.generatedAt + " · " + r.platform + " · Node " + r.node,
      "",
      r.checks.length +
        " control checks passed against disposable synthetic credentials. The observations below come from executed assertions.",
      "",
      "| Threat or condition | Control | Procedure | Expected | Observed | Result | Scope |",
      "|---|---|---|---|---|---|---|",
      ...rows.map((s) => "| " + s + " |"),
      "",
      "## Outside this run",
      "",
      ...r.unverified.map((s) => "- " + s),
      "",
      "Reproduce with `npm run verify`. Run `npm test` for the HTTP administration surface and CLI entry points.",
      "",
    ].join("\n"),
  );
  let last;
  for (let i = 0; i < 11; i++) {
    now = end - (54 - i * 5) * 60000;
    const grant = st.grant("demo", "developer-agent");
    last = grant;
    await runGuest(st, grant.bearer, sampleGuest);
    for (let j = 0; j < i % 3; j++) {
      try {
        await dispatch(st, grant.bearer, {
          tool: "payment_status",
          args: { id: 2 },
        });
      } catch (e) {
        if (e.message !== "budget_exhausted") throw e;
      }
    }
    if (i % 3 === 0) {
      try {
        await dispatch(st, grant.bearer, { tool: "github_identity", args: {} });
      } catch (e) {
        if (e.message !== "policy_denied") throw e;
      }
    }
    if (i < 9) st.revoke(grant.id);
  }
  now = end;
  const state = snapshot(st, "demo", r);
  state.recordedAt = new Date(end).toISOString();
  const asset = (f) => fs.readFileSync(path.join(base, "web", f), "utf8");
  const html = asset("index.html")
    .replace(
      /<link\s+rel="stylesheet"\s+href="\/style\.css"\s*\/?>/,
      () => "<style>" + asset("style.css") + "</style>",
    )
    .replace(
      /<script\s+src="\/app\.js"\s+defer><\/script>/,
      () =>
        "<script>window.ENVSHIELD_RECORDING=" +
        JSON.stringify(state).replaceAll("<", "\\u003c") +
        ";</script><script>" +
        asset("app.js") +
        "</script>",
    );
  if (
    !html.includes("window.ENVSHIELD_RECORDING=") ||
    html.includes('href="/style.css"') ||
    html.includes('src="/app.js"')
  )
    throw Error("Preview assets missing");
  fs.writeFileSync(path.join(out, "EnvShield-Demo.html"), html);
  console.log(
    "Recorded " +
      r.checks.length +
      " successful controls and " +
      state.counts.allowed +
      " admitted fixture operations.",
  );
} finally {
  st.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

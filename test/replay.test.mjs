import { test } from "node:test";
import assert from "node:assert/strict";
import { manifest, shadow } from "../src/policy.mjs";
test("replay compares daily budget and task lifetime without authorizing calls", () => {
  const policy = manifest(
    "demo",
    ["envshield://demo/MOCK_API_KEY"],
    ["payments.status"],
  );
  const candidate = structuredClone(policy);
  candidate.limits.budget = 2;
  candidate.limits.minutes = 1;
  const rows = [
    { id: 1, at: 0, kind: "session.started", session: "s" },
    ...[1000, 2000, 61000].map((at, i) => ({
      at,
      id: i + 2,
      kind: "operation.admitted",
      op: "payments.status",
      agent: "developer-agent",
      session: "s",
    })),
  ];
  const r = shadow(policy, candidate, rows);
  assert.deepEqual(
    r.replay.map((e) => e.after),
    ["allowed", "budget_exhausted", "session_expired"],
  );
  assert(r.replay.every((e) => e.before === "allowed"));
});

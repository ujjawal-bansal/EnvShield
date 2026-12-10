import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Store } from "../src/store.mjs";
import { dispatch } from "../src/broker.mjs";
import { seedOrders } from "../src/gateway.mjs";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "es-bench-")),
  s = new Store(path.join(dir,"state"));
try {
  s.demoProject("bench");
  seedOrders(s, "bench");
  const p = s.project("bench"),
    l = p.policy.limits;
  Object.assign(l, { requests: 100, perMinute: 100, daily: 100, budget: 200 });
  s.approve(p.policy, p.revision);
  const { bearer } = s.grant("bench", "developer-agent");
  const measurements = [];
  for (const [name, args] of [
    ["session_status", {}],
    ["payment_status", { id: 1 }],
    ["list_orders", { limit: 2 }],
  ]) {
    const ms = [];
    for (let i = 0; i < 21; i++) {
      const t = performance.now();
      await dispatch(s, bearer, { tool: name, args });
      if (i) ms.push(performance.now() - t);
    }
    ms.sort((a, b) => a - b);
    measurements.push({
      tool: name,
      n: ms.length,
      p50_ms: +ms[9].toFixed(2),
      p95_ms: +ms[18].toFixed(2),
    });
  }
  console.log(
    JSON.stringify(
      {
        date: new Date().toISOString(),
        platform: process.platform + " " + process.arch,
        node: process.version,
        measurements,
      },
      null,
      2,
    ),
  );
} finally {
  s.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

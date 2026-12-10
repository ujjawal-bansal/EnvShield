import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Store } from "../src/store.mjs";
import { seedOrders } from "../src/gateway.mjs";
import { runContainer } from "../src/container.mjs";

test("local container image completes the bounded task through its private relay", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "es-container-")),
    s = new Store(path.join(tmp, "state"));
  try {
    s.demoProject();
    seedOrders(s, "demo");
    const grant = s.grant("demo", "developer-agent", { cap: 2 });
    const results = await runContainer(
      s,
      grant.bearer,
      "envshield-agent:local",
      process.env.ENVSHIELD_RUNTIME ?? "podman",
    );
    assert.equal(results.length, 2);
    assert.deepEqual(results[0], { status: "paid" });
    assert.equal(results[1].orders.length, 2);
  } finally {
    s.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

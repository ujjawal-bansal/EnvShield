import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { checkPayment } from "../scripts/verify-razorpay.mjs";

const key = "rzp_test_DemoKey1234567";
const secret = "synthetic-payment-secret";
const id = "pay_DemoLookup1234";

test("merchant check refuses live credentials, invalid inputs and piped secrets before dispatch", async () => {
  let called = false;
  for (const [name, value, payment, reason] of [
    [key.replace("test", "live"), secret, id, /test_key_required/],
    [key, "", id, /invalid_test_secret/],
    [key, secret, id + "?extra", /invalid_payment_id/],
  ]) {
    const inputs = [Buffer.from(name), Buffer.from(value)];
    await assert.rejects(checkPayment(...inputs, payment, () => { called = true; }), reason);
    for (const input of inputs) assert(input.every(byte => byte === 0));
  }
  assert(!called);
  const child = spawnSync(process.execPath, ["scripts/verify-razorpay.mjs"],
    { input: [key, secret, id].join("\n"), encoding: "utf8", timeout: 5000 });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /interactive_terminal_required/);
  for (const value of [key, secret, id]) assert(!(child.stdout + child.stderr).includes(value));
});

test("merchant check consumes one grant, rejects extra output and removes disposable state on failures", async () => {
  for (const outcome of ["ok", "extra", "failure"]) {
    const inputs = [Buffer.from(key), Buffer.from(secret)];
    let home, count = 0;
    const run = checkPayment(...inputs, id, async (store, session, op, args) => {
      count++;
      home = store.home;
      assert.equal(op, "razorpay.status");
      assert.deepEqual(args, { id });
      assert.equal(session.cap, 1);
      assert.deepEqual(JSON.parse(session.ops), [op]);
      for (const [name, expected] of [["RAZORPAY_KEY_ID", key], ["RAZORPAY_KEY_SECRET", secret]]) {
        assert.equal(store.secret(session.project, name).value.toString(), expected);
      }
      if (outcome === "failure") throw new Error("transport failed");
      if (outcome === "extra") return { status: "authorized", email: "fixture" };
      return { status: "authorized" };
    });
    if (outcome === "ok") assert.equal(await run, undefined);
    else await assert.rejects(run, outcome === "extra" ? /unexpected_payment_result/ : /internal_error/);
    assert.equal(count, 1);
    assert(!fs.existsSync(home));
    for (const input of inputs) assert(input.every(byte => byte === 0));
  }
});

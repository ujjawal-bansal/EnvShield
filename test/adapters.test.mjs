import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { Store } from "../src/store.mjs";
import { inspect, protect } from "../src/protect.mjs";
import { dispatch } from "../src/broker.mjs";
import { validate } from "../src/policy.mjs";
import { projectResponse } from "../src/gateway.mjs";
import { infer } from "../src/server.mjs";

function setup(t, dotenv) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "es-adapters-"));
  const store = new Store(path.join(root, "state"));
  t.after(() => {
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const cwd = path.join(root, "app");
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, ".env"), dotenv);
  const scan = inspect(cwd, "app");
  assert.equal(protect(store, scan).approved, false);
  const policy = scan.candidate;
  assert.deepEqual(infer(store, "app"), policy);
  store.approve(policy, 0);
  return { store, policy };
}

test("Razorpay needs both bindings and permits status only", async t => {
  const { store, policy } = setup(t,
    "RAZORPAY_KEY_ID=rzp_test_DemoKey1234567\nRAZORPAY_KEY_SECRET=synthetic-payment-secret\n");
  assert.deepEqual(policy.agents["developer-agent"], ["razorpay.status"]);
  for (const key of policy.references)
    assert.throws(() => validate({ ...policy, references: [key] }), /missing_reference/);
  const { bearer } = store.grant("app", "developer-agent", { cap: 2 });
  const id = "pay_DemoLookup1234";
  const seen = await dispatch(store, bearer, { tool: "list_references", args: {} });
  assert.deepEqual(seen.references.map(r => r.reference), policy.references);
  let calls = 0;
  const request = (args, during = () => {}) => dispatch(store, bearer,
    { tool: "razorpay_payment_status", args }, { perform: async () => {
      calls++;
      during();
      return { status: "captured" };
    } });
  for (const args of [{ id: 1 }, { id: "../other" }, { id: id + "?expand=card" },
    { id, method: "POST" }, { id, url: "ignored" }])
    await assert.rejects(request(args), /invalid_arguments/);
  store.changeRef("app", "RAZORPAY_KEY_ID", "disable");
  await assert.rejects(request({ id }), /reference_unavailable/);
  assert.equal(calls, 0);
  store.changeRef("app", "RAZORPAY_KEY_ID", "enable");
  assert.deepEqual(await request({ id }), { status: "captured" });
  await assert.rejects(request({ id }, () => store.changeRef("app", "RAZORPAY_KEY_SECRET", "disable")),
    /reference_unavailable/);
  assert(!JSON.stringify(store.audit()).includes(id));
  assert(!JSON.stringify(store.audit()).includes("synthetic-payment-secret"));
  assert(store.verifyAudit());
});

test("payment projection binds the exact ID and status and removes customer data", () => {
  const id = "pay_DemoLookup1234";
  const data = { id, entity: "payment", status: "authorized", phone: "private" };
  assert.deepEqual(projectResponse("razorpay.status", data, id), { status: "authorized" });
  for (const extra of [{ id: "pay_SomethingElse" }, { entity: "refund" }, { status: "other" }])
    assert.throws(() => projectResponse("razorpay.status", { ...data, ...extra }, id), /upstream_schema/);
});

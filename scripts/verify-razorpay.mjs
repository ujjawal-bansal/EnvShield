// Interactive Test Mode check. Nothing in this script accepts live credentials.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ensure, keys, ref, safeError, tx } from "../src/common.mjs";
import { manifest, razorpayStates, validateArgs } from "../src/policy.mjs";
import { dispatch } from "../src/broker.mjs";
import { Store } from "../src/store.mjs";

const project = "merchant-check";
const agent = "status-reader";
const op = "razorpay.status";

function testKey(value) {
  ensure(/^rzp_test_[A-Za-z0-9]{8,64}$/.test(value), "test_key_required");
}

// The transport override is for trusted unit tests only. The CLI always uses
// the broker's normal HTTPS adapter and never accepts an endpoint or headers.
export async function checkPayment(key, secret, id, perform) {
  let root, store;
  try {
    testKey(key.toString());
    ensure(secret.length >= 8 && secret.length <= 256 &&
      secret.every(byte => byte >= 33 && byte <= 126), "invalid_test_secret");
    ensure(validateArgs(op, { id }), "invalid_payment_id");
    root = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-payment-"));
    store = new Store(path.join(root, "state"));
    const pairs = [["RAZORPAY_KEY_ID", key], ["RAZORPAY_KEY_SECRET", secret]];
    tx(store.db, () => {
      store.create(project);
      for (const [name, value] of pairs) store.put(project, name, value);
    });
    store.approve(manifest(project, pairs.map(([name]) => ref(project, name)), [op], agent), 0);
    const grant = store.grant(project, agent, { cap: 1, minutes: 1 });
    try {
      const result = await dispatch(store, grant.bearer,
        { tool: "razorpay_payment_status", args: { id } }, { perform });
      ensure(keys(result, ["status"]) && razorpayStates.includes(result.status), "unexpected_payment_result");
      const session = await dispatch(store, grant.bearer, { tool: "session_status", args: {} });
      ensure(session.remaining.session === 0, "unexpected_session_quota");
    } finally {
      store.revoke(grant.id);
    }
    ensure(store.verifyAudit(), "audit_integrity_failed");
    const events = store.audit().filter(event => event.session === grant.id);
    const completed = events.filter(event => event.kind === "operation.completed");
    ensure(completed.length === 1 && completed[0].op === op &&
      events.some(event => event.kind === "quota.reached") &&
      events.some(event => event.kind === "session.revoked"), "unexpected_session_history");
    const audit = Buffer.from(JSON.stringify(events));
    for (const value of [key, secret, id, grant.bearer])
      ensure(!audit.includes(value), "unexpected_audit_data");
  } finally {
    key.fill(0);
    secret.fill(0);
    try { store?.close(); }
    finally { if (root) fs.rmSync(root, { recursive: true, force: true }); }
  }
}

async function main() {
  ensure(process.argv.length === 2 && process.stdin.isTTY && process.stdout.isTTY, "interactive_terminal_required");
  console.log("Razorpay Test Mode. One status lookup for an existing test payment. All three inputs are hidden.");
  const rl = createInterface({
    input: process.stdin, terminal: true, historySize: 0,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
  });
  const cancel = new AbortController();
  rl.on("SIGINT", () => cancel.abort());
  rl.on("close", () => cancel.abort());
  const ask = async label => {
    process.stdout.write(label);
    try { return await rl.question("", { signal: cancel.signal }); }
    finally { console.log(); }
  };
  let key, secret, id;
  try {
    try {
      key = Buffer.from(await ask("Test Key ID (rzp_test_...): "));
      testKey(key.toString());
      secret = Buffer.from(await ask("Test Key Secret: "));
      id = await ask("Test payment ID (pay_...): ");
    } finally { rl.close(); }
    await checkPayment(key, secret, id);
    console.log("Razorpay Test Mode passed. One status received, grant revoked and audit verified.");
  } finally {
    key?.fill(0);
    secret?.fill(0);
  }
}

if (import.meta.main) main().catch(error => {
  console.error("Razorpay check failed", error.name === "AbortError" ? "cancelled" : safeError(error));
  process.exitCode = 1;
});

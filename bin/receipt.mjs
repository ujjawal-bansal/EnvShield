import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ensure, Fault, newFile, privateRead } from "../src/common.mjs";
import { verifyCheckpoint } from "../src/checkpoint.mjs";

// A paper copy needs just the sequence number and the complete v1 checkpoint
// tag. The broker can reconstruct the remaining fields from its verified history.
export function issueReceipt(point, out) {
  const code = "ES1-" + point.event + "-" + point.tag.match(/.{8}/g).join("-") + "\n";
  if (out !== undefined) newFile(out, code);
  else process.stdout.write(code);
}

async function prompt() {
  ensure(process.stdin.isTTY && process.stderr.isTTY, "interactive_receipt_or_input_required");
  const cancel = new AbortController();
  const rl = createInterface({
    input: process.stdin, historySize: 0, terminal: true,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
  });
  rl.on("SIGINT", () => cancel.abort());
  rl.on("close", () => cancel.abort());
  process.stderr.write("Enter the saved ES1 code (hidden) and press Return: ");
  try {
    return await rl.question("", { signal: cancel.signal });
  } catch {
    throw new Fault("receipt_cancelled");
  } finally {
    rl.close();
    process.stderr.write("\n");
  }
}

export async function readReceipt(file) {
  const text = file === undefined ? await prompt() : privateRead(file, 128).toString();
  const match = /^ES1-(0|[1-9][0-9]{0,15})-([0-9a-f]{8}(?:-[0-9a-f]{8}){7})(?:\r?\n)?$/i.exec(text);
  ensure(match && Number.isSafeInteger(Number(match[1])), "invalid_receipt");
  return { event: Number(match[1]), tag: match[2].replaceAll("-", "").toLowerCase() };
}

// Caller holds a snapshot of a verified store. A receipt authenticates a
// prefix, so extra legitimate events may follow the recorded event.
export function checkReceipt(store, { event, tag }) {
  const { uuid } = store.one("SELECT uuid FROM integrity WHERE id=1");
  const currentEvent = store.one("SELECT coalesce(max(id),0) AS n FROM events").n;
  ensure(event <= currentEvent, "checkpoint_history_mismatch");
  const signature = event === 0 ? "" : store.one("SELECT signature FROM events WHERE id=?", event)?.signature;
  ensure(typeof signature === "string", "checkpoint_history_mismatch");
  verifyCheckpoint(store, { version: 1, store: uuid, event, signature, tag });
  return { verified: true, throughEvent: event, currentEvent, laterEvents: currentEvent - event };
}

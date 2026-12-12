#!/usr/bin/env node
import { ensure, safeError } from "../src/common.mjs";
import { retainCheckpoint } from "../src/retention.mjs";

// Run only as the separate custodian. A trusted pipe provides one checkpoint.
try {
  ensure(process.argv.length === 3 && !process.stdin.isTTY, "expected_directory_and_stdin");
  let bytes = Buffer.alloc(0);
  for await (const chunk of process.stdin) {
    ensure(bytes.length + chunk.length <= 512, "retained_record_too_large");
    bytes = Buffer.concat([bytes, chunk]);
  }
  console.log(JSON.stringify(retainCheckpoint(process.argv[2], bytes)));
} catch (err) {
  console.error("Checkpoint retention failed", safeError(err));
  process.exitCode = 1;
}

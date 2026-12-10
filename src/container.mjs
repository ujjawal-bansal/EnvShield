import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { lines } from "./framing.mjs";
import { dispatch } from "./broker.mjs";
import { ensure, Fault, safeError } from "./common.mjs";
// stdout is the guest's request pipe. No host mount, session bearer or host network.
export async function runContainer(store, bearer, image, runtime = "podman") {
  ensure(
    ["podman", "docker"].includes(runtime) &&
      /^[a-z0-9][a-z0-9./:_-]{0,180}$/.test(image),
    "invalid_container",
  );
  store.session(bearer);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "envshield-cid-")),
    cidfile = path.join(dir, "cid");
  const p = spawn(
    runtime,
    [
      "run",
      "--cidfile",
      cidfile,
      "--rm",
      "--interactive",
      "--pull=never",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pids-limit=32",
      "--memory=128m",
      "--cpus=1",
      "--user=65534:65534",
      image,
    ],
    { stdio: ["pipe", "pipe", "ignore"] },
  );
  const done = new Promise((resolve) => {
    p.once("error", () => resolve(127));
    p.once("close", resolve);
  });
  const timeout = setTimeout(() => p.kill("SIGKILL"), 30000),
    results = [];
  p.stdin.on("error", () => {});
  try {
    for await (const line of lines(p.stdout, 2048)) {
      ensure(results.length < 25, "guest_step_limit");
      let result;
      try {
        result = await dispatch(store, bearer, JSON.parse(line));
      } catch (e) {
        result = { error: safeError(e) };
      }
      results.push(result);
      p.stdin.write(JSON.stringify(result) + "\n");
    }
    ensure((await done) === 0, "container_unavailable_or_failed");
    return results;
  } finally {
    clearTimeout(timeout);
    p.stdin.end();
    p.kill();
    try {
      if (fs.existsSync(cidfile)) {
        const cid = fs.readFileSync(cidfile, "utf8").trim();
        if (/^[a-f0-9]{64}$/.test(cid))
          spawnSync(runtime, ["rm", "--force", cid], {
            timeout: 5000,
            stdio: "ignore",
          });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Store, restoreProject } from "../src/store.mjs";
import { enrollMaster } from "../src/custody.mjs";
import {
  ensure,
  Fault,
  newFile,
  readRegular,
  privateRead,
  safeError,
  slug,
  token,
  integer,
} from "../src/common.mjs";
import { inspect, protect } from "../src/protect.mjs";
import { validate, shadow } from "../src/policy.mjs";
import { verify, sampleGuest } from "../src/verify.mjs";
import { serveMCP } from "../src/mcp.mjs";
import { loadSession, agentCall } from "../src/client.mjs";
import { runGuest } from "../src/wasm.mjs";
import { runContainer } from "../src/container.mjs";
import { snapshot } from "../src/overview.mjs";
import {
  listen,
  loadReport,
  saveReport,
  writeGrant,
  infer,
} from "../src/server.mjs";
import { demo } from "../src/demo.mjs";
import { seedOrders } from "../src/gateway.mjs";

import { CheckpointLog, initCheckpointLog } from "../src/checkpoint-log.mjs";
import { writeCheckpoint, checkCheckpoint, signedCheckpoint } from "../src/checkpoint.mjs";
import { issueReceipt, readReceipt, checkReceipt } from "./receipt.mjs";
import { upgradeCopy } from "../src/upgrade.mjs";
import { backupState, restoreState } from "../src/state-backup.mjs";

const help = `EnvShield 0.3 • local credential broker
Usage: envshield COMMAND [argument] [options]

Quick start
  demo                         Run the synthetic two-operation guest and one denial
  dashboard                    Start the administrator UI on 127.0.0.1
  verify | attack-test         Exercise defensive contracts on disposable fixtures
  doctor                       Check runtime, permissions, audit chain and set-up

Projects & vault
  upgrade-copy V1_STATE --home NEW_STATE   Create a verified, separate v2 store
  init [DIRECTORY]             Create a default-deny project named for this folder
  keychain-enroll NAME --input FILE   Add a 32-byte master key to macOS Keychain once
  scan | protect [DIRECTORY]   Preview this folder. Use protect --apply to import
  list                         Show reference metadata
  add | rotate NAME            Read secret from private --input FILE (no terminal echo)
  disable | enable NAME        Switch reference use
  delete NAME --confirm        Delete a stored reference
  checkpoint FILE              Write a signed audit checkpoint to separate storage
  checkpoint-receipt           Print a private offline code or save a new --out FILE
  check-receipt                Check a code from a hidden prompt or private --input FILE
  export-checkpoint            Pipe one signed record to a trusted custodian
  check-retention              Require current local and separately retained checkpoints
  check-checkpoint FILE        Validate the recorded audit prefix
  init-checkpoint-log FILE     Start a new automatic checkpoint log for an existing store
  backup FILE                  New, encrypted project backup
  restore FILE --recovery-key FILE [--apply]   Verify first, restore into empty names
  backup-state FILE            Seal all broker projects, policies, usage and audit records
  check-recovery FILE          Rehearse recovery and compare with the current broker
                               Requires recovery key, log and retained directory
                               Use --local-only for a rehearsal without a custodian
  restore-state FILE --recovery-key FILE [--checkpoint FILE]
                               Verify only. Add --apply --home NEW_DIR for a locked copy
  demo-setup                   Install the synthetic service and orders fixture

Authorization
  policy                       Print the trusted current manifest
  compile                      Suggest a candidate from trusted inventory
  validate FILE                Check a portable manifest without approving
  simulate FILE                Compare candidate grants and replay recorded operations
  approve FILE --revision N    Install a reviewed policy and revoke existing sessions
  grant --agent NAME           Mint a private session file; optionally --out FILE
                               [--ops op1,op2] [--minutes N] [--cap N]
  revoke ID                    Revoke a session
  lockdown | resume            Stop admissions or allow issuing fresh grants
  audit [--query TEXT]         Sanitized JSON timeline; use --out FILE for export
  score                        Explain the health score
  canary                       Show the synthetic decoy for this project
  snapshot                     Print current dashboard state
  hook DIRECTORY --apply       Install an optional Git pre-commit filename guard

Agent integrations
  request TOOL --session FILE [--args '{}']    Call the running broker over loopback
  mcp --session FILE           Serve MCP over stdio, forwards to the running broker
  mcp-config --session FILE    Print a client configuration for an issued session
  run [GUEST.wasm] --session FILE              Trusted launch of an isolated guest
  container IMAGE --session FILE [--runtime podman|docker]   Trusted offline image launch

Key source: --key-file FILE or --keychain NAME (macOS, optional native build)
Recovery: use --recovery-keychain NAME instead of --recovery-key FILE on macOS.
Use --checkpoint-log FILE or ENVSHIELD_CHECKPOINT_LOG on every broker start.
Add --retained-dir DIR or ENVSHIELD_RETAINED_DIR for custodian checkpoints.
Common options: --home PRIVATE_DIR, --project NAME, --port 4317, --dry-run, --help
scan and protect use the folder name. init uses it for an explicit directory,
package.json or .env project. Other commands and empty-folder init default to demo.
Override with --project NAME. Default state: ~/.envshield. Default agent: developer-agent.
--out FILE creates a new file. Existing output files are preserved.`;
const opts = {};
for (const k of [
  "home",
  "project",
  "agent",
  "input",
  "out",
  "ops",
  "minutes",
  "cap",
  "session",
  "port",
  "args",
  "revision",
  "query",
  "runtime",
  "recovery-key",
  "key-file",
  "keychain",
  "recovery-keychain",
  "checkpoint",
  "checkpoint-log",
  "retained-dir",
])
  opts[k] = { type: "string" };
for (const k of ["dry-run", "apply", "confirm", "help", "local-only"])
  opts[k] = { type: "boolean" };
const emit = (v, file) => {
  const out = JSON.stringify(v, null, 2) + "\n";
  if (file) newFile(file, out);
  else process.stdout.write(out);
};
async function main() {
  const { positionals: pos, values: o } = parseArgs({
    options: opts,
    allowPositionals: true,
  });
  const [cmd, arg] = pos;
  ensure(!o["local-only"] || cmd === "check-recovery", "unexpected_local_only");
  if (!cmd || cmd === "help" || o.help) {
    console.log(help);
    return;
  }
  const home = path.resolve(
    o.home ??
      process.env.ENVSHIELD_HOME ??
      path.join(os.homedir(), ".envshield"),
  );
  const folderCommand = ["init", "scan", "protect"].includes(cmd);
  if (folderCommand) ensure(pos.length <= 2, "expected_one_directory");
  const directory = folderCommand ? fs.realpathSync(arg ?? ".") : undefined;
  if (directory) ensure(fs.statSync(directory).isDirectory(), "project_directory_required");
  const useFolder = directory && (cmd !== "init" || arg ||
    ["package.json", ".env"].some(name => fs.existsSync(path.join(directory, name))));
  const p = o.project ?? (useFolder
    ? path.basename(directory).toLowerCase().replace(/[^a-z0-9-]+/g, "-")
    : "demo");
  ensure(slug(p), "invalid_project");
  const port = Number(o.port ?? 4317);
  ensure(integer(port, cmd === "dashboard" ? 0 : 1, 65535), "invalid_port");
  if (cmd === "mcp-config") {
    ensure(o.session, "session_file_required");
    const session = path.resolve(o.session);
    loadSession(session);
    return emit({ mcpServers: { envshield: {
      command: process.execPath,
      args: [fileURLToPath(import.meta.url), "mcp", "--session", session, "--port", String(port)],
    } } }, o.out);
  }
  if (cmd === "mcp" || cmd === "request") {
    const bearer = loadSession(o.session);
    const call = (r) => agentCall(port, bearer, r);
    if (cmd === "mcp") await serveMCP(process.stdin, process.stdout, call);
    else
      emit(await call({ tool: arg, args: JSON.parse(o.args ?? "{}") }), o.out);
    return;
  }
  if (cmd === "keychain-enroll") {
    ensure(
      pos.length === 2 && o.input && Object.keys(o).length === 1,
      "expected_keychain_alias_and_input",
    );
    return emit(enrollMaster(arg, o.input));
  }
  const keyFile = o["key-file"] ?? process.env.ENVSHIELD_KEY_FILE;
  const keychain = o.keychain ?? process.env.ENVSHIELD_KEYCHAIN;
  const recoveryKeychain = o["recovery-keychain"];
  ensure(keyFile === undefined || keychain === undefined, "conflicting_key_providers");
  if (cmd === "restore" || cmd === "restore-state" || cmd === "check-recovery") {
    ensure(o["recovery-key"] || recoveryKeychain, "recovery_key_required");
    ensure(
      o["recovery-key"] === undefined || recoveryKeychain === undefined,
      "conflicting_recovery_keys",
    );
  }
  const checkpoint = o.checkpoint ?? process.env.ENVSHIELD_CHECKPOINT;
  const checkpointLog = o["checkpoint-log"] ?? process.env.ENVSHIELD_CHECKPOINT_LOG;
  const retainedDir = o["retained-dir"] ?? process.env.ENVSHIELD_RETAINED_DIR;
  ensure(retainedDir !== "", "retention_directory_required");
  ensure(retainedDir === undefined || checkpointLog, "retention_requires_checkpoint_log");
  ensure(checkpoint !== "", "checkpoint_path_required");
  ensure(checkpointLog !== "", "checkpoint_log_path_required");
  ensure(!(checkpoint && checkpointLog), "conflicting_checkpoint_sources");
  if (cmd === "checkpoint-receipt" || cmd === "check-receipt") {
    const issuing = cmd === "checkpoint-receipt";
    ensure(pos.length === 1 && Object.keys(o).every(k =>
      ["home", "key-file", "keychain", "checkpoint", "checkpoint-log", "retained-dir",
        issuing ? "out" : "input"].includes(k)), "invalid_receipt_options");
    ensure(fs.statSync(path.join(home, "state.db")).size > 0, "existing_store_required");
    const input = issuing ? undefined : await readReceipt(o.input);
    // Do not advance either checkpoint when looking for evidence of a rollback.
    const source = new Store(home, { keyFile, keychain });
    try {
      const log = checkpointLog && new CheckpointLog(source, checkpointLog, retainedDir);
      const point = issuing ? signedCheckpoint(source) : input;
      const result = source.transaction(() => {
        ensure(source.verifyAudit(), "audit_integrity_failed");
        if (checkpoint) checkCheckpoint(source, checkpoint);
        if (log) {
          const status = log.sync(false);
          ensure(status.throughEvent === status.currentEvent, "checkpoint_log_behind");
        }
        return checkReceipt(source, point);
      });
      if (!issuing) return emit(result);
      ensure(result.laterEvents === 0, "checkpoint_changed_retry");
      return issueReceipt(point, o.out);
    } finally { source.close(); }
  }
  if (cmd === "check-retention") {
    ensure(pos.length === 1 && Object.keys(o).every(k =>
      ["home", "key-file", "keychain", "checkpoint-log", "retained-dir"].includes(k)),
      "invalid_retention_check");
    ensure(checkpointLog, "checkpoint_log_required");
    ensure(retainedDir, "retained_checkpoint_required");
    ensure(fs.statSync(path.join(home, "state.db")).size > 0, "existing_store_required");
    // A monitoring pass must never catch a lagging log up by opening a writer.
    const source = new Store(home, { keyFile, keychain });
    try {
      const log = new CheckpointLog(source, checkpointLog, retainedDir);
      const progress = source.transaction(() => {
        ensure(source.verifyAudit(), "audit_integrity_failed");
        return log.sync(false);
      });
      ensure(progress.throughEvent === progress.currentEvent, "checkpoint_log_behind");
      ensure(progress.retainedThroughEvent === progress.currentEvent, "retained_checkpoint_behind");
      return emit(progress);
    } finally { source.close(); }
  }
  if (cmd === "check-recovery") {
    ensure(arg && pos.length === 2 && Object.keys(o).every((k) => [
      "home", "recovery-key", "recovery-keychain", "checkpoint-log", "retained-dir",
      "local-only", "out",
    ].includes(k)), "invalid_recovery_check");
    ensure(checkpointLog, "checkpoint_log_required");
    if (o["local-only"]) ensure(!retainedDir, "retention_cannot_be_ignored");
    else ensure(retainedDir, "retained_checkpoint_required");
    return emit(restoreState(arg, o["recovery-key"], {
      recoveryKeychain, checkpointLog, retainedDir, compareHome: home,
    }), o.out);
  }
  if (cmd === "export-checkpoint") {
    ensure(checkpointLog && pos.length === 1 && !process.stdout.isTTY &&
      Object.keys(o).every((k) => ["home", "key-file", "keychain", "checkpoint-log", "retained-dir"].includes(k)),
      "expected_checkpoint_log_and_pipe");
  }
  if (cmd === "init-checkpoint-log") {
    ensure(arg && pos.length === 2 && !o.out && !o.apply && !o["dry-run"] &&
      !checkpointLog, "expected_new_checkpoint_log_path");
    ensure(fs.statSync(path.join(home, "state.db")).size > 0, "existing_store_required");
  }
  function openStore() {
    const store = new Store(home, { keyFile, keychain, checkpointLog, retainedDir });
    try {
      if (checkpoint) checkCheckpoint(store, checkpoint);
      return store;
    } catch (e) {
      store.close();
      throw e;
    }
  }
  if (cmd === "restore") {
    ensure(arg && pos.length === 2, "expected_project_backup_path");
    const apply = o.apply && !o["dry-run"];
    ensure(apply || (o.checkpoint === undefined && o["checkpoint-log"] === undefined &&
      o["retained-dir"] === undefined),
      "project_preview_has_no_checkpoint");
    let destination;
    try {
      const result = restoreProject(arg, {
        recoveryFile: o["recovery-key"],
        recoveryKeychain,
        openDestination: apply ? () => (destination = openStore()) : undefined,
      });
      return emit(result, o.out);
    } finally {
      destination?.close();
    }
  }
  if (cmd === "backup-state" || cmd === "restore-state") {
    ensure(
      arg && o.out === undefined && o.project === undefined && pos.length === 2,
      "expected_state_backup_path",
    );
    if (cmd === "restore-state") {
      ensure(!o.apply || (o.home && !o["dry-run"]), "restore_requires_fresh_home");
      const result = restoreState(arg, o["recovery-key"], {
        recoveryKeychain,
        checkpoint,
        checkpointLog,
        retainedDir,
        destination: o.apply ? home : undefined,
      });
      return emit(result);
    }
    ensure(!o.apply && !o["dry-run"], "unexpected_backup_flags");
    ensure(
      fs.statSync(path.join(home, "state.db")).size > 0,
      "existing_store_required",
    );
    const source = openStore();
    try {
      return emit(await backupState(source, arg, checkpoint));
    } finally {
      source.close();
    }
  }
  if (cmd === "upgrade-copy") {
    ensure(arg && o.home && !keyFile && keychain === undefined && !checkpointLog, "upgrade_requires_source_and_new_home");
    return emit(await upgradeCopy(arg, home));
  }
  if (["protect", "scan"].includes(cmd)) {
    const scan = inspect(directory, p);
    if (!o.apply || o["dry-run"] || cmd === "scan")
      return emit(scan.preview, o.out);
    const rel = path.relative(scan.root, home);
    ensure(
      rel.startsWith(".." + path.sep) || path.isAbsolute(rel),
      "broker_home_must_be_outside_project",
    );
    const st = openStore();
    try {
      emit(protect(st, scan), o.out);
    } finally {
      st.close();
    }
    return;
  }
  if (cmd === "hook") {
    ensure(arg && o.apply, "explicit_apply_required");
    const root = fs.realpathSync(arg),
      git = path.join(root, ".git"),
      hooks = path.join(git, "hooks");
    ensure(
      fs.lstatSync(git).isDirectory() && fs.lstatSync(hooks).isDirectory(),
      "regular_git_hooks_directory_required",
    );
    newFile(
      path.join(hooks, "pre-commit"),
      fs.readFileSync(new URL("../scripts/pre-commit", import.meta.url)),
    );
    fs.chmodSync(path.join(hooks, "pre-commit"), 0o700);
    return emit({ installed: true });
  }
  if (cmd === "validate") {
    validate(JSON.parse(readRegular(arg)));
    return emit({ valid: true });
  }
  const st = openStore();
  try {
    let result;
    switch (cmd) {
      case "demo":
        result = await demo(st);
        break;
      case "demo-setup":
        st.demoProject(p);
        seedOrders(st, p);
        result = { project: p, synthetic: true };
        break;
      case "dashboard":
        await listen(st, port);
        return;
      case "verify":
      case "attack-test": {
        result = await verify();
        saveReport(st, result);
        if (result.checks.some((c) => c.status === "FAIL"))
          process.exitCode = 1;
        break;
      }
      case "init":
        st.transaction(() => st.create(p));
        result = { project: p, revision: st.project(p).revision };
        break;
      case "list":
        st.project(p);
        result = st.refs(p);
        break;
      case "policy":
        result = st.project(p).policy;
        break;
      case "compile":
        st.project(p);
        result = infer(st, p);
        break;
      case "simulate":
        result = shadow(
          st.project(p).policy,
          JSON.parse(readRegular(arg)),
          st.audit(500).filter((e) => e.project === p),
        );
        break;
      case "approve": {
        const m = validate(JSON.parse(readRegular(arg)));
        ensure(m.project === p, "wrong_project");
        result = { revision: st.approve(m, Number(o.revision)) };
        break;
      }
      case "grant":
        result = writeGrant(
          st,
          p,
          o.agent ?? "developer-agent",
          {
            ops: o.ops?.split(","),
            minutes: o.minutes ? Number(o.minutes) : undefined,
            cap: o.cap ? Number(o.cap) : undefined,
          },
          o.out,
        );
        return emit(result);
      case "run":
        result = await runGuest(st, loadSession(o.session), arg ?? sampleGuest);
        break;
      case "container":
        result = await runContainer(st, loadSession(o.session), arg, o.runtime);
        break;
      case "revoke":
        st.revoke(arg);
        result = { revoked: true };
        break;
      case "lockdown":
      case "resume":
        st.lock(cmd === "lockdown");
        result = { locked: st.locked() };
        break;
      case "add":
      case "rotate": {
        st.project(p);
        const mock = arg === "MOCK_API_KEY";
        ensure(!mock || cmd === "rotate", "reserved_mock_key");
        const b = mock
          ? Buffer.from("es_demo_" + token())
          : privateRead(o.input, 8192);
        try {
          if (cmd === "rotate")
            ensure(
              st.refs(p).some((r) => r.reference.endsWith("/" + arg)),
              "unknown_reference",
            );
          st.transaction(() =>
            st.put(p, arg, mock ? b : b.toString().replace(/\r?\n$/, ""), {
              replace: cmd === "rotate",
              synthetic: mock,
            }),
          );
        } finally {
          b.fill(0);
        }
        result = { updated: true };
        break;
      }
      case "delete":
      case "enable":
      case "disable":
        ensure(cmd !== "delete" || o.confirm, "explicit_confirmation_required");
        st.changeRef(p, arg, cmd);
        result = { updated: true };
        break;
      case "backup":
        result = { count: st.backup(p, arg) };
        break;
      case "audit":
        result = st
          .audit(-1)
          .filter(
            (e) =>
              (!o.project || e.project === p) &&
              (!o.query || JSON.stringify(e).includes(o.query)),
          );
        break;
      case "canary":
        result = st.canary(p);
        break;
      case "snapshot":
        result = snapshot(st, p, loadReport(st));
        break;
      case "score":
        result = snapshot(st, p, loadReport(st)).health;
        break;
      case "init-checkpoint-log":
        result = initCheckpointLog(st, arg);
        break;
      case "checkpoint":
        result = writeCheckpoint(st, arg);
        break;
      case "export-checkpoint":
        process.stdout.write(JSON.stringify(signedCheckpoint(st)) + "\n");
        return;
      case "check-checkpoint":
        result = checkCheckpoint(st, arg);
        break;
      case "doctor":
        result = {
          node: process.version,
          platform: process.platform,
          architecture: process.arch,
          privateStore: true,
          schema: 2,
          keyProvider: st.keyProvider,
          keyFile: st.keyFile,
          auditIntegrity: st.verifyAudit(),
          checkpointLog: st.checkpointLog?.inspect() ?? null,
          locked: st.locked(),
          projects: st.all("SELECT id,revision FROM projects"),
          guest: "numeric WebAssembly",
          dashboardBind: "127.0.0.1",
        };
        break;
      default:
        throw new Fault("unknown_command_see_help");
    }
    emit(result, o.out);
  } finally {
    st.close();
  }
}
main().catch((e) => {
  let reason = safeError(e);
  if (reason === "internal_error") {
    const mapped = {
      EEXIST: "output_exists",
      ENOENT: "file_or_directory_missing",
      EPERM: "operating_system_permission_denied",
      EADDRINUSE: "port_in_use",
      EACCES: "permission_denied",
      ERR_PARSE_ARGS_UNKNOWN_OPTION: "unknown_option_see_help",
      ERR_PARSE_ARGS_INVALID_OPTION_VALUE: "missing_option_value",
    };
    reason =
      mapped[e.code] ??
      (e instanceof SyntaxError
        ? "invalid_json_or_format"
        : "invalid_input_or_system_error");
  }
  console.error("EnvShield • " + reason);
  process.exitCode = 1;
});

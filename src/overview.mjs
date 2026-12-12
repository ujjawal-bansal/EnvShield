import fs from "node:fs";
import path from "node:path";
import { OPS } from "./policy.mjs";
import { inspect } from "./protect.mjs";
import { spawnSync } from "node:child_process";
export function health(store, project, report) {
  const p = store.project(project),
    base = store.home;
  const dir = store.one(
    "SELECT directory FROM workspaces WHERE project=?",
    project,
  )?.directory;
  let scan;
  try {
    if (dir) scan = inspect(dir, project);
  } catch {}
  const gitIgnored = () => {
    if (!dir) return false;
    const r = spawnSync(
      "git",
      ["-c", "core.fsmonitor=false", "check-ignore", "-q", "--", ".env"],
      { cwd: dir, timeout: 1000, stdio: "ignore" },
    );
    return r.status === 0;
  };
  const checks = [
    [
      20,
      "Vault authentication",
      () => {
        for (const row of store.all(
          "SELECT name FROM secrets WHERE project=? AND enabled=1",
          project,
        ))
          store.secret(project, row.name).value.fill(0);
        return store.refs(project).some((r) => r.enabled);
      },
      "Add an active reference and verify that it decrypts.",
    ],
    [
      10,
      "Private broker files",
      () =>
        (fs.statSync(path.join(base, "state.db")).mode & 0o077) === 0 &&
        (store.keyProvider === "macos-keychain" ||
          (fs.statSync(store.keyFile).mode & 0o077) === 0),
      "Restrict the key and database to the broker account.",
    ],
    [
      15,
      "Approved scope",
      () => p.revision > 0,
      "Review and approve the project manifest.",
    ],
    [
      10,
      "Expiry and quotas",
      () =>
        p.revision > 0 &&
        p.policy.limits.minutes <= 60 &&
        p.policy.limits.requests <= 100,
      "Use a session of at most 60 minutes and 100 requests.",
    ],
    [
      10,
      "Audit integrity",
      () => store.verifyAudit(),
      "Investigate an invalid audit chain.",
    ],
    [
      15,
      "Verification suite",
      () =>
        report?.checks?.length > 0 &&
        report.checks.every((r) => r.status === "PASS"),
      "Run the local verification suite and review failures.",
    ],
    [
      5,
      "Plaintext dotenv exposure",
      () =>
        !!scan &&
        scan.vars.size === 0 &&
        scan.preview.files.every(
          (f) => (fs.lstatSync(path.join(dir, f)).mode & 0o077) === 0,
        ),
      "Remove or isolate original dotenv files after verifying recovery. Restrict remaining files to their owner. Detection covers supported dotenv names only.",
    ],
    [
      5,
      "Git excludes .env",
      gitIgnored,
      "Verify the registered workspace ignores its root .env and that it is untracked. Review history separately.",
    ],
    [
      10,
      "Agent isolation",
      () => false,
      "Verify the boundary of each deployed agent. A broker cannot attest editor or host access.",
    ],
  ].map(([weight, label, test, action]) => {
    let ok = false;
    try {
      ok = !!test();
    } catch {}
    return { weight, label, ok, action };
  });
  return {
    score: checks.reduce((v, c) => v + (c.ok ? c.weight : 0), 0),
    checks,
  };
}
function checkpointStatus(store) {
  if (!store.checkpointLog) return null;
  if (store.checkpointFailed) return { state: "restart" };
  try {
    const { throughEvent, currentEvent } = store.checkpointLog.inspect();
    return { state: throughEvent === currentEvent ? "current" : "behind", throughEvent, currentEvent };
  } catch {
    return { state: "unavailable" };
  }
}

export function snapshot(store, selected, report) {
  const projects = store.all("SELECT id,revision FROM projects ORDER BY id");
  const project = selected || projects[0]?.id;
  const events = store.audit(500);
  if (!project)
    return {
      projects,
      project: null,
      checkpointLog: checkpointStatus(store),
      locked: store.locked(),
      events: [],
      report: null,
    };
  const p = store.project(project),
    local = events.filter(
      (e) =>
        e.project === project ||
        ["access.locked", "access.resumed", "store.restored"].includes(e.kind),
    );
  const sessions = store
    .all(
      "SELECT id,agent,expires,revoked,cap FROM sessions WHERE project=? ORDER BY rowid DESC LIMIT 100",
      project,
    )
    .map((s) => ({
      ...s,
      used: store.one("SELECT COUNT(*) n FROM uses WHERE session=?", s.id).n,
      state: s.revoked
        ? "revoked"
        : s.expires <= store.now()
          ? "expired"
          : "active",
    }));
  const start = Math.floor(store.now() / 86400000) * 86400000,
    usage = store.one(
      "SELECT COUNT(*) requests,coalesce(sum(units),0) units FROM uses WHERE project=? AND at>=?",
      project,
      start,
    );
  const counts = {};
  for (const row of store.all(
    "SELECT json_extract(data,'$.kind') kind,COUNT(*) n FROM events WHERE json_extract(data,'$.project')=? GROUP BY kind",
    project,
  ))
    counts[row.kind] = row.n;
  const buckets = Array.from({ length: 12 }, (_, i) => ({
    start: Math.floor(store.now() / 300000) * 300000 - (11 - i) * 300000,
    allowed: 0,
    blocked: 0,
  }));
  const window = store.all(
    "SELECT data FROM events WHERE json_extract(data,'$.project')=? AND json_extract(data,'$.at')>=?",
    project,
    buckets[0].start,
  );
  for (const r of window) {
    const e = JSON.parse(r.data),
      b = buckets[Math.floor((e.at - buckets[0].start) / 300000)];
    if (b) {
      if (e.kind === "operation.admitted") b.allowed++;
      if (["operation.blocked", "session.denied"].includes(e.kind)) b.blocked++;
    }
  }
  return {
    projects,
    project,
    checkpointLog: checkpointStatus(store),
    revision: p.revision,
    policy: p.policy,
    refs: store.refs(project),
    sessions,
    usage,
    events: local,
    buckets,
    alerts: local.filter((e) =>
      [
        "operation.blocked",
        "session.denied",
        "canary.triggered",
        "quota.reached",
      ].includes(e.kind),
    ),
    locked: store.locked(),
    catalog: OPS,
    counts: {
      allowed: counts["operation.admitted"] ?? 0,
      blocked:
        (counts["operation.blocked"] ?? 0) + (counts["session.denied"] ?? 0),
      active: store.one(
        "SELECT COUNT(*) n FROM sessions WHERE project=? AND expires>? AND revoked=0",
        project,
        store.now(),
      ).n,
    },
    health: health(store, project, report),
    canary: store.canary(project),
    report: report ?? null,
    history: store
      .all(
        "SELECT revision,policy FROM history WHERE project=? ORDER BY revision DESC LIMIT 20",
        project,
      )
      .map((r) => ({ ...r, policy: JSON.parse(r.policy) })),
  };
}

import fs from "node:fs";
import path from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  ensure,
  Fault,
  hash,
  mac,
  token,
  slug,
  keyName,
  ref,
  ownDir,
  newFile,
  privateRead,
  equal,
  tx,
  integer,
} from "./common.mjs";
import { seal, unseal, subkey } from "./crypto.mjs";
import { manifest, validate, known, digest } from "./policy.mjs";

import { CheckpointLog } from "./checkpoint-log.mjs";
import { loadKey, recoveryMaster } from "./custody.mjs";
import { openVerified, checkAudit, tailTag, policyTag } from "./integrity.mjs";

export class Store {
  constructor(home, { clock = Date.now, keyFile, keychain, checkpointLog, retainedDir, allowLegacy = false } = {}) {
    ensure(retainedDir === undefined || checkpointLog, "retention_requires_checkpoint_log");
    if (checkpointLog !== undefined)
      ensure(fs.statSync(path.join(home, "state.db")).size > 0, "existing_store_required");
    process.umask(0o077);
    ownDir(home);
    this.home = home;
    this.now = clock;
    const dbfile = path.join(home, "state.db");
    ensure(
      allowLegacy || !fs.existsSync(path.join(home, ".upgrading")),
      "upgrade_in_progress",
    );
    if (fs.existsSync(dbfile)) {
      const s = fs.lstatSync(dbfile);
      ensure(
        s.isFile() &&
          s.uid === process.getuid() &&
          s.nlink === 1 &&
          !(s.mode & 0o077),
        "private_file_required",
      );
    }
    const custody = loadKey(home, keyFile, keychain);
    this.master = custody.bytes;
    this.keyFile = custody.file;
    this.keychain = keychain;
    this.keyProvider = keychain === undefined ? "file" : "macos-keychain";
    try {
      this.key = subkey(this.master, "vault");
      this.logKey = subkey(this.master, "audit");
      this.db = new DatabaseSync(dbfile, { allowExtension: false });
      this.db.exec(
        "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;",
      );
      openVerified(this, allowLegacy);
      if (checkpointLog !== undefined) {
        this.checkpointLog = new CheckpointLog(this, checkpointLog, retainedDir);
        this.checkpointLog.publish();
      }
    } catch (e) {
      this.close();
      throw e;
    }
  }
  close() {
    try {
      this.db?.close();
    } finally {
      this.master.fill(0);
      this.key?.fill(0);
      this.logKey?.fill(0);
    }
  }
  one(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
  run(sql, ...args) {
    return this.db.prepare(sql).run(...args);
  }
  transaction(action) {
    return this.#commit(action, false);
  }
  #commit(action, restricting) {
    if (!this.checkpointLog) return tx(this.db, action);
    // A running administrator must still be able to lock down or revoke
    // during a storage outage. Report the publication error after the change.
    if (!restricting) ensure(!this.checkpointFailed, "checkpoint_restart_required");
    const result = tx(this.db, () => {
      if (!restricting) this.checkpointLog.sync(true);
      return action();
    });
    // Never publish uncommitted events. Reacquire the writer lock and publish
    // the newest committed head, even if another process committed in between.
    try {
      this.checkpointLog.publish();
    } catch {
      this.checkpointFailed = true;
      throw new Fault("checkpoint_publication_failed_after_commit");
    }
    return result;
  }
  event(kind, fields = {}) {
    const prev = this.one(
      "SELECT id,signature FROM events ORDER BY id DESC LIMIT 1",
    );
    const id = (prev?.id ?? 0) + 1;
    const data = JSON.stringify({ id, at: this.now(), kind, ...fields });
    ensure(this.db.isTransaction, "audit_transaction_required");
    const head = this.one("SELECT tail FROM integrity WHERE id=1");
    ensure(
      equal(
        head?.tail,
        tailTag(this.logKey, prev?.id ?? 0, prev?.signature ?? ""),
      ),
      "audit_integrity_failed",
    );
    const signature = mac(this.logKey, (prev?.signature ?? "") + data);
    this.run("INSERT INTO events VALUES(?,?,?)", id, data, signature);
    this.run(
      "UPDATE integrity SET tail=? WHERE id=1",
      tailTag(this.logKey, id, signature),
    );
  }
  audit(limit = 250) {
    return this.all(
      "SELECT data FROM events ORDER BY id DESC LIMIT ?",
      limit,
    ).map((r) => JSON.parse(r.data));
  }
  verifyAudit() {
    return checkAudit(this);
  }
  project(id) {
    ensure(slug(id), "invalid_project");
    const row = this.one("SELECT * FROM projects WHERE id=?", id);
    ensure(row, "unknown_project");
    ensure(
      equal(
        row.policy_tag,
        policyTag(this.logKey, id, row.revision, row.policy),
      ),
      "policy_integrity_failed",
    );
    return { ...row, policy: JSON.parse(row.policy) };
  }
  create(id) {
    ensure(slug(id), "invalid_project");
    const json = JSON.stringify(manifest(id));
    this.run(
      "INSERT OR IGNORE INTO projects(id,policy,policy_tag) VALUES(?,?,?)",
      id,
      json,
      policyTag(this.logKey, id, 0, json),
    );
  }
  refs(id) {
    return this.all(
      "SELECT name,enabled FROM secrets WHERE project=? ORDER BY name",
      id,
    ).map((r) => ({ reference: ref(id, r.name), enabled: !!r.enabled }));
  }
  put(project, name, value, { replace = false, synthetic = false } = {}) {
    ensure(
      keyName(name) &&
        Buffer.byteLength(value) > 0 &&
        Buffer.byteLength(value) <= 8192,
      "invalid_secret",
    );
    ensure(name !== "MOCK_API_KEY" || synthetic, "reserved_mock_key");
    ensure(name !== "DIAGNOSTICS_TRAP", "reserved_canary_name");
    const exists = this.one(
      "SELECT 1 FROM secrets WHERE project=? AND name=?",
      project,
      name,
    );
    ensure(!exists || replace, "secret_exists");
    const b = Buffer.from(value);
    try {
      const cipher = seal(this.key, ref(project, name), b);
      this.run(
        "INSERT INTO secrets VALUES(?,?,?,1,?) ON CONFLICT(project,name) DO UPDATE SET ciphertext=excluded.ciphertext,verifier=excluded.verifier",
        project,
        name,
        cipher,
        synthetic ? hash(b) : null,
      );
      this.event(exists ? "secret.rotated" : "secret.added", {
        project,
        reference: ref(project, name),
      });
    } finally {
      b.fill(0);
    }
  }
  secret(project, name) {
    const r = this.one(
      "SELECT * FROM secrets WHERE project=? AND name=?",
      project,
      name,
    );
    ensure(r?.enabled, "reference_unavailable");
    return {
      value: unseal(this.key, ref(project, name), r.ciphertext),
      verifier: r.verifier,
    };
  }
  demoProject(project = "demo") {
    this.transaction(() => {
      this.create(project);
      if (
        !this.one(
          "SELECT 1 FROM secrets WHERE project=? AND name=?",
          project,
          "MOCK_API_KEY",
        )
      )
        this.put(project, "MOCK_API_KEY", "es_demo_" + token(), {
          synthetic: true,
        });
      if (this.project(project).revision === 0)
        this.approveInner(
          manifest(
            project,
            [ref(project, "MOCK_API_KEY")],
            ["payments.status", "orders.list"],
          ),
        );
    });
  }
  approveInner(m) {
    validate(m);
    const p = this.project(m.project);
    const refs = new Set(this.refs(m.project).map((r) => r.reference));
    ensure(
      m.references.every((x) => refs.has(x)),
      "missing_reference",
    );
    const revision = p.revision + 1,
      data = JSON.stringify(m);
    this.run("INSERT INTO history VALUES(?,?,?)", m.project, revision, data);
    this.run(
      "UPDATE projects SET policy=?,revision=?,policy_tag=? WHERE id=?",
      data,
      revision,
      policyTag(this.logKey, m.project, revision, data),
      m.project,
    );
    this.run("UPDATE sessions SET revoked=1 WHERE project=?", m.project);
    this.event("policy.approved", {
      project: m.project,
      revision,
      digest: digest(m),
    });
    return revision;
  }
  approve(m, expected) {
    return this.transaction(() => {
      ensure(expected === this.project(m.project).revision, "stale_revision");
      return this.approveInner(m);
    });
  }
  grant(project, agent, options = {}) {
    return this.transaction(() => {
      const p = this.project(project),
        l = p.policy.limits;
      ensure(!this.locked(), "lockdown");
      ensure(
        Object.hasOwn(p.policy.agents, agent) && p.policy.agents[agent].length,
        "no_approved_operations",
      );
      const ops = options.ops ?? p.policy.agents[agent],
        minutes = options.minutes ?? l.minutes,
        cap = options.cap ?? l.requests;
      ensure(
        Array.isArray(ops) &&
          ops.length &&
          ops.every((o) => known(o) && p.policy.agents[agent].includes(o)) &&
          integer(minutes, 1, l.minutes) &&
          integer(cap, 1, l.requests),
        "invalid_task_scope",
      );
      const bearer = token(),
        id = randomUUID(),
        expires = this.now() + minutes * 60000;
      this.run(
        "INSERT INTO sessions VALUES(?,?,?,?,?,0,?,?)",
        id,
        hash(bearer),
        project,
        agent,
        expires,
        JSON.stringify(ops),
        cap,
      );
      this.event("session.started", {
        project,
        agent,
        session: id,
        revision: p.revision,
      });
      return { id, bearer, expires };
    });
  }
  session(bearer) {
    ensure(!this.checkpointFailed, "checkpoint_restart_required");
    ensure(
      typeof bearer === "string" && bearer.length === 43,
      "invalid_session",
    );
    const s = this.one("SELECT * FROM sessions WHERE digest=?", hash(bearer));
    ensure(s, "invalid_session");
    ensure(!this.locked(), "lockdown");
    ensure(!s.revoked, "session_revoked");
    ensure(s.expires > this.now(), "session_expired");
    return s;
  }
  locked() {
    return !!this.one("SELECT lockdown FROM settings WHERE id=1").lockdown;
  }
  lock(on) {
    this.#commit(() => {
      this.run("UPDATE settings SET lockdown=?", Number(on));
      if (on) this.run("UPDATE sessions SET revoked=1");
      this.event(on ? "access.locked" : "access.resumed");
    }, on === true);
  }
  revoke(id) {
    this.#commit(() => {
      const s = this.one("SELECT * FROM sessions WHERE id=?", id);
      ensure(s, "unknown_session");
      this.run("UPDATE sessions SET revoked=1 WHERE id=?", id);
      this.event("session.revoked", {
        session: id,
        project: s.project,
        agent: s.agent,
      });
    }, true);
  }
  changeRef(project, name, action) {
    ensure(
      keyName(name) && ["enable", "disable", "delete"].includes(action),
      "invalid_action",
    );
    this.transaction(() => {
      const r =
        action === "delete"
          ? this.run(
              "DELETE FROM secrets WHERE project=? AND name=?",
              project,
              name,
            )
          : this.run(
              "UPDATE secrets SET enabled=? WHERE project=? AND name=?",
              Number(action === "enable"),
              project,
              name,
            );
      ensure(r.changes, "unknown_reference");
      this.event("secret." + action, {
        project,
        reference: ref(project, name),
      });
    });
  }
  canary(project) {
    this.project(project);
    return {
      reference: ref(project, "DIAGNOSTICS_TRAP"),
      decoy: "es_canary_" + mac(this.logKey, "decoy/" + project).slice(0, 24),
    };
  }
  usage(s) {
    const now = this.now(),
      day = Math.floor(now / 86400000) * 86400000;
    return {
      session: this.one("SELECT COUNT(*) n FROM uses WHERE session=?", s.id).n,
      minute: this.one(
        "SELECT COUNT(*) n FROM uses WHERE session=? AND at>?",
        s.id,
        now - 60000,
      ).n,
      ...this.one(
        "SELECT COUNT(*) daily,coalesce(sum(units),0) budget FROM uses WHERE project=? AND at>=?",
        s.project,
        day,
      ),
    };
  }
  backup(project, file) {
    const rows = this.all(
      "SELECT name,ciphertext,enabled,verifier FROM secrets WHERE project=?",
      this.project(project).id,
    );
    const data = JSON.stringify({
      v: 1,
      project,
      rows: rows.map((r) => ({
        ...r,
        ciphertext: Buffer.from(r.ciphertext).toString("base64"),
      })),
    });
    const key = subkey(this.master, "backup");
    try {
      newFile(file, seal(key, "EnvShield backup v1", data));
    } finally {
      key.fill(0);
    }
    return rows.length;
  }
  restore(file, recoveryFile, apply = false, recoveryKeychain) {
    return restoreProject(file, {
      recoveryFile, recoveryKeychain,
      openDestination: apply ? () => this : undefined,
    });
  }
}

// The caller owns the destination. Authenticate the envelope before opening it.
// A preview checks every encrypted record without touching a broker database.
export function restoreProject(file, { recoveryFile, recoveryKeychain, openDestination }) {
  const master = recoveryMaster(recoveryFile, recoveryKeychain);
  let key, plain, source;
  try {
    key = subkey(master, "backup");
    plain = unseal(key, "EnvShield backup v1", privateRead(file));
    source = subkey(master, "vault");
    const { v, project, rows } = JSON.parse(plain.toString());
    ensure(v === 1 && slug(project) && Array.isArray(rows), "invalid_backup");
    const store = openDestination?.();
    function processRows() {
      if (store) store.create(project);
      for (const r of rows) {
        const b = unseal(
          source,
          ref(project, r.name),
          Buffer.from(r.ciphertext, "base64"),
        );
        try {
          if (store) {
            store.put(project, r.name, b, {
              synthetic: r.name === "MOCK_API_KEY",
            });
            if (!r.enabled)
              store.run(
                "UPDATE secrets SET enabled=0 WHERE project=? AND name=?",
                project,
                r.name,
              );
          }
        } finally {
          b.fill(0);
        }
      }
      if (store) store.event("backup.restored", { project });
    }
    if (store) store.transaction(processRows);
    else processRows();
    return { project, count: rows.length, restored: !!store };
  } finally {
    master.fill(0);
    key?.fill(0);
    source?.fill(0);
    plain?.fill(0);
  }
}

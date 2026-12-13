import { ensure, integer, keys, keyName, slug, ref, hash } from "./common.mjs";
export const paymentIdPattern = "^pay_[A-Za-z0-9]{8,32}$";
export const razorpayStates = ["created", "authorized", "captured", "refunded", "failed"];
export const OPS = Object.freeze({
  "payments.status": {
    service: "mock-payments",
    method: "GET",
    destination: "private mock pipe",
    endpoint: "/v1/payments/:id",
    key: "MOCK_API_KEY",
    units: 2,
    tokens: 0,
  },
  "orders.list": {
    service: "local-orders",
    method: "SELECT",
    destination: "read-only fixture database",
    endpoint: "orders (id, status)",
    key: null,
    units: 0,
    tokens: 0,
  },
  "github.identity": {
    service: "github",
    method: "GET",
    destination: "api.github.com:443",
    endpoint: "/user",
    key: "GITHUB_TOKEN",
    units: 0,
    tokens: 0,
  },
  "github.rate_limit": {
    service: "github",
    method: "GET",
    destination: "api.github.com:443",
    endpoint: "/rate_limit",
    key: "GITHUB_TOKEN",
    units: 0,
    tokens: 0,
  },
  "razorpay.status": {
    service: "razorpay",
    method: "GET",
    destination: "api.razorpay.com:443",
    endpoint: "/v1/payments/:id",
    key: "RAZORPAY_KEY_SECRET",
    additionalKeys: ["RAZORPAY_KEY_ID"],
    units: 0,
    tokens: 0,
  },
  "mysql.queue_summary": {
    service: "mysql",
    method: "SELECT",
    destination: "local MySQL socket",
    endpoint: "envshield_waiting (queued_at)",
    key: "MYSQL_QUEUE_DSN",
    units: 0,
    tokens: 0,
  },
});
export const known = (op) => Object.hasOwn(OPS, op);
export function operationKeys(op) {
  const spec = OPS[op];
  return spec?.key ? [spec.key, ...(spec.additionalKeys ?? [])] : [];
}
export function suggestedOperations(has) {
  return ["github.identity", "razorpay.status", "mysql.queue_summary"]
    .filter(op => operationKeys(op).every(has));
}
export const defaults = () => ({
  minutes: 30,
  requests: 20,
  perMinute: 10,
  daily: 80,
  budget: 40,
});
export function manifest(
  project,
  refs = [],
  operations = [],
  agent = "developer-agent",
) {
  return {
    version: 1,
    project,
    references: [...refs].sort(),
    agents: { [agent]: operations },
    limits: defaults(),
    canaryAction: "revoke",
  };
}
export function validate(m) {
  ensure(
    keys(m, [
      "version",
      "project",
      "references",
      "agents",
      "limits",
      "canaryAction",
    ]) &&
      m.version === 1 &&
      slug(m.project),
    "invalid_manifest",
  );
  ensure(
    Array.isArray(m.references) &&
      m.references.length <= 128 &&
      new Set(m.references).size === m.references.length &&
      m.references.every(
        (x) =>
          typeof x === "string" &&
          x.startsWith(ref(m.project, "")) &&
          keyName(x.slice(ref(m.project, "").length)),
      ),
    "invalid_references",
  );
  ensure(
    keys(m.agents, Object.keys(m.agents ?? {})) &&
      Object.keys(m.agents).length <= 32,
    "invalid_agents",
  );
  for (const [name, ops] of Object.entries(m.agents)) {
    ensure(
      slug(name) &&
        Array.isArray(ops) &&
        ops.length <= Object.keys(OPS).length &&
        new Set(ops).size === ops.length &&
        ops.every(known),
      "invalid_grant",
    );
    for (const op of ops)
      ensure(
        operationKeys(op).every(key => m.references.includes(ref(m.project, key))),
        "missing_reference",
      );
  }
  const l = m.limits;
  ensure(
    keys(l, ["minutes", "requests", "perMinute", "daily", "budget"]) &&
      integer(l.minutes, 1, 480) &&
      integer(l.requests, 1, 1000) &&
      integer(l.perMinute, 1, 120) &&
      integer(l.daily, 1, 10000) &&
      integer(l.budget, 0, 20000),
    "invalid_limits",
  );
  ensure(["alert", "revoke"].includes(m.canaryAction), "invalid_canary_action");
  return m;
}
export function validateArgs(op, a) {
  if (op === "razorpay.status")
    return keys(a, ["id"]) && typeof a.id === "string" && new RegExp(paymentIdPattern).test(a.id);
  if (op === "payments.status") return keys(a, ["id"]) && integer(a.id, 1, 3);
  if (op === "orders.list") return keys(a, ["limit"]) && integer(a.limit, 1, 5);
  return ["github.identity", "github.rate_limit", "mysql.queue_summary"].includes(op) && keys(a, []);
}
export const digest = (m) => hash(JSON.stringify(m));
export function assess(m, agent, op) {
  if (!known(op)) return "unknown_operation";
  if (!Object.hasOwn(m.agents, agent) || !m.agents[agent].includes(op))
    return "policy_denied";
  return "allowed";
}
export function shadow(current, candidate, events) {
  validate(candidate);
  ensure(current.project === candidate.project, "wrong_project");
  const grants = (m) =>
    Object.entries(m.agents)
      .flatMap(([a, ops]) => ops.map((o) => a + " / " + o))
      .sort();
  const before = grants(current),
    after = grants(candidate);
  const oldTrace = evaluateTrace(current, events),
    newTrace = evaluateTrace(candidate, events);
  return {
    added: after.filter((x) => !before.includes(x)),
    removed: before.filter((x) => !after.includes(x)),
    changedLimits: Object.keys(current.limits)
      .filter((k) => current.limits[k] !== candidate.limits[k])
      .map((k) => ({
        limit: k,
        from: current.limits[k],
        to: candidate.limits[k],
      })),
    replay: oldTrace.map((e, i) => ({
      id: e.id,
      agent: e.agent,
      op: e.op,
      before: e.verdict,
      after: newTrace[i].verdict,
    })),
    scope:
      "Recorded admission attempts in this window, assuming full policy grants. Earlier usage, narrower task grants and live upstream behavior are excluded.",
    advice: after
      .filter((x) => !events.some((e) => e.agent + " / " + e.op === x))
      .map((x) => "Review unused grant: " + x),
  };
}

// Simulate admissions against the provided trace; use no database writes or credentials.
function evaluateTrace(m, events) {
  const daily = new Map(),
    sessions = new Map(),
    started = new Map(),
    replay = [];
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    if (e.kind === "session.started") {
      started.set(e.session, e.at);
      continue;
    }
    if (
      !known(e.op) ||
      !["operation.admitted", "operation.blocked"].includes(e.kind)
    )
      continue;
    // Post-admission upstream failures are already represented by an admission.
    if (
      e.kind === "operation.blocked" &&
      ![
        "policy_denied",
        "rate_limit",
        "session_quota",
        "daily_quota",
        "budget_exhausted",
      ].includes(e.reason)
    )
      continue;
    const l = m.limits,
      scope = e.session ?? e.agent,
      day = Math.floor(e.at / 86400000);
    const dayUse = daily.get(day) ?? { n: 0, units: 0 },
      session = sessions.get(scope) ?? { n: 0, recent: [] };
    session.recent = session.recent.filter((t) => t > e.at - 60000);
    let verdict = assess(m, e.agent, e.op);
    if (verdict === "allowed") {
      if (started.has(scope) && e.at >= started.get(scope) + l.minutes * 60000)
        verdict = "session_expired";
      else if (session.n >= l.requests) verdict = "session_quota";
      else if (session.recent.length >= l.perMinute) verdict = "rate_limit";
      else if (dayUse.n >= l.daily) verdict = "daily_quota";
      else if (dayUse.units + OPS[e.op].units > l.budget)
        verdict = "budget_exhausted";
    }
    if (verdict === "allowed") {
      session.n++;
      session.recent.push(e.at);
      dayUse.n++;
      dayUse.units += OPS[e.op].units;
    }
    sessions.set(scope, session);
    daily.set(day, dayUse);
    replay.push({ id: e.id, agent: e.agent, op: e.op, verdict });
  }
  return replay;
}

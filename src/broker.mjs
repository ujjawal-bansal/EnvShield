import { ensure, keys, ref, safeError, Fault, hash } from "./common.mjs";
import { OPS, known, assess, validateArgs, operationKeys, paymentIdPattern } from "./policy.mjs";
import { execute } from "./gateway.mjs";

export const toolsList = [
  ["session_status", "Read session expiry, grants and quotas.", {}],
  ["list_references", "List references used by this task.", {}],
  [
    "check_reference",
    "Check availability of a scoped reference.",
    { reference: { type: "string" } },
  ],
  [
    "check_permission",
    "Check a task permission without making a request.",
    { operation: { type: "string" } },
  ],
  [
    "payment_status",
    "Get one synthetic payment status.",
    { id: { type: "integer", minimum: 1, maximum: 3 } },
  ],
  [
    "list_orders",
    "Read synthetic orders from an approved view.",
    { limit: { type: "integer", minimum: 1, maximum: 5 } },
  ],
  ["github_identity", "Get the authenticated GitHub account type.", {}],
  ["github_rate_limit", "Check the remaining GitHub core REST quota.", {}],
  ["mysql_queue_summary", "Count waiting entries and average elapsed wait in minutes.", {}],
  ["razorpay_payment_status", "Read the status of one Razorpay payment.",
    { id: { type: "string", pattern: paymentIdPattern } }],
].map(([name, description, properties]) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
}));
export const opTool = {
  payment_status: "payments.status",
  list_orders: "orders.list",
  github_identity: "github.identity",
  github_rate_limit: "github.rate_limit",
  mysql_queue_summary: "mysql.queue_summary",
  razorpay_payment_status: "razorpay.status",
};
const toolOp = Object.fromEntries(
  Object.entries(opTool).map(([a, b]) => [b, a]),
);
export const nameFor = (op) => toolOp[op];
const validTool = (name) =>
  typeof name === "string" && toolsList.some((t) => t.name === name);
export async function dispatch(
  store,
  bearer,
  request,
  { perform = execute } = {},
) {
  let s, op, revision;
  const fields = () => ({
    project: s.project,
    agent: s.agent,
    session: s.id,
    ...(revision !== undefined ? { revision } : {}),
    ...(op
      ? {
          op,
          ...(OPS[op].key ? { reference: ref(s.project, OPS[op].key) } : {}),
        }
      : {}),
  });
  try {
    s = store.session(bearer);
    const p = store.project(s.project),
      m = p.policy,
      l = m.limits,
      grants = JSON.parse(s.ops);
    revision = p.revision;
    const canary = store.canary(s.project);
    if (
      [request?.args?.reference, request?.args?.operation].some(
        (v) => v === canary.reference || v === canary.decoy,
      )
    ) {
      store.transaction(() => {
        if (m.canaryAction === "revoke")
          store.run("UPDATE sessions SET revoked=1 WHERE id=?", s.id);
        store.event("canary.triggered", {
          ...fields(),
          reason: m.canaryAction,
        });
      });
      throw new Fault("canary_detected");
    }
    ensure(
      keys(request, ["tool", "args"]) && validTool(request.tool),
      "unknown_tool",
    );
    const { tool, args } = request;
    const schema = toolsList.find((t) => t.name === tool).inputSchema;
    ensure(
      keys(args, schema.required) &&
        schema.required.every((k) => Object.hasOwn(args, k)),
      "invalid_arguments",
    );
    if (tool === "check_reference")
      ensure(
        typeof args.reference === "string" && args.reference.length <= 200,
        "invalid_arguments",
      );
    if (tool === "check_permission")
      ensure(
        typeof args.operation === "string" && args.operation.length <= 80,
        "invalid_arguments",
      );
    const usage = store.usage(s);
    const status = {
      id: s.id,
      project: s.project,
      agent: s.agent,
      expires: s.expires,
      operations: grants,
      revision,
      remaining: {
        session: Math.max(0, s.cap - usage.session),
        minute: Math.max(0, l.perMinute - usage.minute),
        daily: Math.max(0, l.daily - usage.daily),
        budget: Math.max(0, l.budget - usage.budget),
      },
    };
    if (tool === "session_status") return status;
    const refs = store
      .refs(s.project)
      .filter((r) =>
        grants.some(
          (o) => operationKeys(o).some(key => r.reference === ref(s.project, key)),
        ),
      );
    if (tool === "list_references") return { references: refs };
    if (tool === "check_reference") {
      const match = refs.find((r) => r.reference === args.reference);
      store.transaction(() => {
        store.session(bearer);
        store.event("reference.checked", {
          ...fields(),
          ...(match ? { reference: match.reference } : {}),
          reason: match?.enabled ? "available" : "unavailable",
        });
      });
      return { available: !!match?.enabled };
    }
    if (tool === "check_permission")
      return {
        allowed:
          known(args.operation) &&
          grants.includes(args.operation) &&
          assess(m, s.agent, args.operation) === "allowed",
      };
    op = opTool[tool];
    ensure(known(op), "unknown_operation");
    store.transaction(() => {
      store.session(bearer);
      ensure(
        grants.includes(op) && assess(m, s.agent, op) === "allowed",
        "policy_denied",
      );
      ensure(validateArgs(op, args), "invalid_arguments");
      requireBindings(store, s.project, op);
      const u = store.usage(s);
      ensure(u.session < s.cap, "session_quota");
      ensure(u.minute < l.perMinute, "rate_limit");
      ensure(u.daily < l.daily, "daily_quota");
      ensure(u.budget + OPS[op].units <= l.budget, "budget_exhausted");
      store.run(
        "INSERT INTO uses VALUES(?,?,?,?)",
        store.now(),
        s.project,
        s.id,
        OPS[op].units,
      );
      store.event("operation.admitted", fields());
      if (
        u.session + 1 === s.cap ||
        u.daily + 1 === l.daily ||
        (OPS[op].units && u.budget + OPS[op].units === l.budget)
      )
        store.event("quota.reached", fields());
    });
    const result = await perform(store, s, op, args);
    store.transaction(() => {
      store.session(bearer);
      requireBindings(store, s.project, op);
      store.event("operation.completed", fields());
    });
    return result;
  } catch (e) {
    const reason = safeError(e);
    if (store.checkpointFailed) throw new Fault(reason);
    if (s)
      store.transaction(() =>
        store.event("operation.blocked", { ...fields(), reason }),
      );
    else if (
      ["session_expired", "session_revoked", "lockdown"].includes(reason) &&
      typeof bearer === "string" &&
      bearer.length === 43
    ) {
      const row = store.one(
        "SELECT project,agent,id FROM sessions WHERE digest=?",
        hash(bearer),
      );
      if (row)
        store.transaction(() =>
          store.event("session.denied", {
            project: row.project,
            agent: row.agent,
            session: row.id,
            reason,
          }),
        );
    }
    throw new Fault(reason);
  }
}

function requireBindings(store, project, op) {
  for (const key of operationKeys(op))
    ensure(store.one("SELECT enabled FROM secrets WHERE project=? AND name=?", project, key)?.enabled,
      "reference_unavailable");
}

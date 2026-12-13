(function application() {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const paths = {
    overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    vault: "M6 10h12v11H6z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
    agents:
      "M3 20v-2a5 5 0 0 1 10 0v2 M8 11a4 4 0 1 0 0-8 4 4 0 1 0 0 8 M16 4a4 4 0 0 1 0 7 M16 14a5 5 0 0 1 5 5",
    policy: "M5 3h10l4 4v14H5z M8 10h8 M8 14h8 M8 18h5",
    activity: "M2 12h5l3-8 4 16 3-8h5",
    shield: "M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5z M8 12l3 3 5-6",
    budget: "M3 20h18 M5 16v-4 M10 16V8 M15 16V4 M20 16v-6",
    database:
      "M3 6c0-5 18-5 18 0s-18 5-18 0z M3 6v12c0 5 18 5 18 0V6 M3 12c0 5 18 5 18 0",
    alert: "M12 3L2 20h20z M12 8v6 M12 16v1",
    code: "M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16",
    settings:
      "M3 6h8m4 0h6 M3 12h3m4 0h11 M3 18h11m4 0h3 M11 3v6 M6 9v6 M14 15v6",
    projects: "M3 6h7l2 2h9v12H3z",
    test: "M8 3h8 M10 3v6L4 20h16L14 9V3 M7 15h10",
    arrow: "M4 12h16 M14 6l6 6-6 6",
    check: "M4 12l5 5L20 6",
  };
  const icon = (k) =>
    `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[k] || paths.shield}"/></svg>`;
  const groups = [
    [
      "Workspace",
      [
        ["overview", "Overview"],
        ["activity", "Activity timeline"],
        ["vault", "Secret vault"],
        ["projects", "Projects"],
        ["agents", "Agent sessions"],
      ],
    ],
    [
      "Controls",
      [
        ["policy", "Access policies"],
        ["budget", "Usage & budgets"],
        ["database", "Database gateway"],
        ["alert", "Alerts & canaries"],
      ],
    ],
    [
      "Assurance",
      [
        ["shield", "Security health"],
        ["test", "Verification lab"],
        ["code", "Integrations"],
        ["settings", "Settings"],
      ],
    ],
  ];
  const pages = Object.fromEntries(groups.flatMap((g) => g[1]));
  const recorded = !!window.ENVSHIELD_RECORDING;
  let state = window.ENVSHIELD_RECORDING || null,
    ticket = "",
    page = "overview",
    candidate = "",
    busy = false,
    filter = "",
    timer;
  const date = (t) =>
    new Date(t).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  const time = (t) =>
    new Date(t).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  const tag = (t, c = "") => `<span class="tag ${c}">${esc(t)}</span>`;
  const btn = (action, label, cls = "", v = "") =>
    `<button type="button" class="${cls}" data-action="${action}" data-value="${esc(v)}">${esc(label)}</button>`;
  const go = (k, label) => btn("go", label, "textbtn", k);
  const panel = (title, body, aside = "") =>
    `<section class="panel"><div class="panel-head"><h2>${esc(title)}</h2>${aside}</div>${body}</section>`;
  const empty = (text) => `<div class="empty">${esc(text)}</div>`;
  const pre = (o) =>
    `<pre>${esc(typeof o === "string" ? o : JSON.stringify(o, null, 2))}</pre>`;
  const table = (hs, rows) =>
    rows.length
      ? `<div class="table-wrap"><table><thead><tr>${hs.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
      : empty("No records in this view.");
  const title = (h, sub, actions = "") =>
    `<div class="page-head"><div>${tag(recorded ? "Recorded synthetic demo" : state?.locked ? "Broker locked" : "Local broker", state?.locked ? "bad" : "")}<h1>${esc(h)}</h1><p class="lead">${esc(sub)}</p></div>${actions}</div>`;
  const metric = (name, n, note, k) =>
    `<div class="metric"><div class="metric-top">${esc(name)}${icon(k)}</div><strong>${esc(n)}</strong><small>${esc(note)}</small></div>`;
  const bar = (used, total) =>
    `<div class="bar"><svg viewBox="0 0 100 1" preserveAspectRatio="none" aria-label="${esc(used)} of ${esc(total)}"><rect width="${Math.min(100, (100 * used) / Math.max(1, total))}" height="1" fill="var(--teal)"/></svg></div>`;
  const kv = (k, v) =>
    `<div class="pair"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  function connectorPanel(s, title, op, description) {
    const spec = s.catalog[op];
    if (!spec) return "";
    const names = [spec.key, ...(spec.additionalKeys || [])];
    const bound = names.every(key => s.refs.some(r => r.enabled &&
      r.reference === "envshield://" + s.project + "/" + key));
    const approved = Object.entries(s.policy.agents)
      .filter(([, ops]) => ops.includes(op)).map(([agent]) => agent);
    return panel(title,
      '<p class="hint">' + esc(description) + "</p>" + kv("Permission", op) +
      kv("Approved agents", approved.join(", ") || "None") + pre(names.join("\n")) +
      go(bound ? "policy" : "vault", bound ? "Review access →" : "Review credentials →"),
      tag(bound ? "Keys available" : "Keys missing", bound ? "" : "neutral"));
  }
  function updateOperations() {
    const ops = state.policy.agents[$("agent-name").value];
    $("grant-scope").innerHTML = ops.map(op => `<option>${esc(op)}</option>`).join("") +
      (ops.length > 1 ? '<option value="*">All approved operations</option>' : "");
  }
  function applePanel(check) {
    if (!check) return "";
    const states = {
      unsupported: ["Mac required", "neutral", "Run this optional check on an Apple silicon Mac with Apple Intelligence."],
      untested: ["Not run", "neutral", "No live model result is available for this installation."],
      running: ["In progress", "neutral", "Compiling the Swift client or waiting for the on-device model."],
      stale: ["Run again", "warn", "The software has changed or the last check did not finish."],
      unreadable: ["Unavailable", "warn", "The local check record could not be validated."],
      failed: ["Failed", "bad", check.reason === "apple_model_manager_1008"
        ? "Apple Model Manager returned error 1008 during generation. The live tool calls are unverified."
        : "The live check did not finish successfully. Review the result in Terminal."],
      passed: ["Passed", "", "The model selected both tools. The broker verified their results, the two-request quota, revocation and audit history."],
    };
    const [label, style, hint] = states[check.state] || states.unreadable;
    return panel("Apple Foundation Models",
      (check.at ? kv(check.state === "running" ? "Started" : "Last live check", esc(date(check.at))) : "") +
      '<p class="hint">' + hint + '</p>' +
      (check.state === "unsupported" ? "" :
        '<p class="hint">In Finder, open <code>Verify-Apple.command</code> inside the full EnvShield project folder. The live check uses synthetic data. Fixed-input tests do not change this result.</p>'),
      tag(label, style));
  }
  function checkpointPanel(log) {
    const label = "Automatic checkpoints";
    if (!log)
      return panel(label, '<p class="hint">To record audit progress, initialize a separate checkpoint log and configure the trusted launcher.</p>', tag("Off", "neutral"));
    if (log.state === "restart" || log.state === "unavailable")
      return panel(label, '<p class="hint">Check the protected log and broker history before restarting. A change may already have committed.</p>', tag(log.state === "restart" ? "Restart required" : "Unavailable", "bad"));
    const current = log.state === "current";
    const separate = Number.isSafeInteger(log.retainedThroughEvent);
    const lag = separate && log.retainedThroughEvent < log.currentEvent;
    return panel(label,
      kv("Last checkpoint", "Event " + log.throughEvent) +
      kv("Latest audit event", "Event " + log.currentEvent) +
      kv("Separate account", separate ? "Event " + log.retainedThroughEvent : "Not configured") +
      '<p class="hint">' + (lag ? "The custodian has not yet retained the latest audit events."
        : separate ? "The broker verified the latest retained checkpoint against its audit history."
        : "The local log covers all projects. Configure a separate account to retain a copy.") + '</p>',
      tag(!current ? "Behind" : lag ? "Retention behind" : separate ? "Current" : "Current locally",
        !current || lag ? "warn" : ""));
  }
  function toast(msg) {
    clearTimeout(timer);
    $("toast").textContent = msg;
    $("toast").hidden = false;
    timer = setTimeout(() => ($("toast").hidden = true), 5000);
  }
  function confirmAction(t, b) {
    $("dlg-title").textContent = t;
    $("dlg-body").textContent = b;
    const d = $("dialog");
    d.returnValue = "cancel";
    d.showModal();
    return new Promise((res) =>
      d.addEventListener("close", () => res(d.returnValue === "confirm"), {
        once: true,
      }),
    );
  }
  async function api(url, body) {
    const r = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + ticket,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const v = await r.json();
    if (v.error === "admin_login_required") {
      if (state) window.location.reload();
      throw Error("Choose the .ticket file from the current launcher window.");
    }
    if (!r.ok) throw Error(v.error || "Request failed");
    return v;
  }
  async function refresh(p) {
    state = await api(
      "/api/state" + (p ? "?project=" + encodeURIComponent(p) : ""),
    );
  }
  function nav() {
    $("nav").innerHTML = groups
      .map(
        ([g, links]) =>
          `<span class="nav-group">${g}</span>${links.map(([k, t]) => `<button data-action="go" data-value="${k}" class="${page === k ? "active" : ""}" ${page === k ? 'aria-current="page"' : ""}>${icon(k)}${t}</button>`).join("")}`,
      )
      .join("");
  }
  function login(msg = "") {
    ticket = "";
    state = null;
    page = "overview";
    candidate = "";
    filter = "";
    document.body.classList.add("signed-out");
    $("sign-out").hidden = true;
    $("project").replaceChildren();
    $("main").innerHTML = `
      <section class="panel stack">
        <div class="brand"><span class="mark" aria-hidden="true">⬡</span>EnvShield</div>
        <h1>Administrator sign-in</h1>
        <p>Choose the private <strong>.ticket</strong> file shown in Terminal when you started EnvShield.</p>
        <label class="field">Dashboard ticket
          <input type="file" id="ticket" accept=".ticket" aria-describedby="ticket-help">
        </label>
        ${msg ? `<p role="alert">${esc(msg)}</p>` : ""}
        <p id="ticket-help" class="hint">On Mac, click Choose file, press <kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>G</kbd> in the file picker, paste the full path from Terminal and press Return.</p>
      </section>`;
    $("main").className = "login";
    $("project").disabled = true;
  }
  const eventLabel = (k) =>
    ({
      "operation.admitted": "Request allowed",
      "operation.completed": "Operation completed",
      "operation.blocked": "Request blocked",
      "session.denied": "Session denied",
      "session.started": "Session started",
      "session.revoked": "Session revoked",
      "secret.added": "Reference added",
      "secret.rotated": "Credential rotated",
      "policy.approved": "Policy approved",
      "canary.triggered": "Canary triggered",
      "quota.reached": "Quota reached",
      "project.protected": "Project protected",
      "store.restored": "Broker restored in lockdown",
      "backup.restored": "Project credentials restored",
      "access.locked": "Broker locked",
      "access.resumed": "Broker resumed",
    })[k] || k;
  function events(rows, n = 8) {
    return rows.length
      ? rows
          .slice(0, n)
          .map((e) => {
            const bad = [
              "operation.blocked",
              "session.denied",
              "canary.triggered",
            ].includes(e.kind);
            return `<div class="timeline-line"><span class="event-icon ${bad ? "bad" : ""}">${icon(bad ? "alert" : e.kind.startsWith("session") ? "agents" : "check")}</span><div><strong>${esc(eventLabel(e.kind))}</strong><small>${esc([e.op || e.reference || e.agent, e.reason].filter(Boolean).join(" · ") || e.project || "Broker")}</small></div><time datetime="${new Date(e.at).toISOString()}" title="${esc(date(e.at))}">${esc(time(e.at))}</time></div>`;
          })
          .join("")
      : empty("No security events recorded.");
  }
  function chart() {
    const b = state.buckets,
      max = Math.max(1, ...b.flatMap((r) => [r.allowed, r.blocked]));
    let grid = "",
      bars = "";
    for (const y of [10, 35, 60, 85])
      grid += `<path d="M0 ${y}H360" stroke="var(--border)" stroke-dasharray="2 4"/>`;
    b.forEach((r, i) => {
      for (const [j, k, c] of [
        [0, "allowed", "--teal"],
        [1, "blocked", "--red"],
      ]) {
        const h = (72 * r[k]) / max;
        bars += `<rect x="${i * 30 + 6 + j * 9}" y="${86 - h}" width="7" height="${h}" rx="2" fill="var(${c})"><title>${esc(time(r.start))} · ${r[k]} ${k}</title></rect>`;
      }
    });
    return `<div class="pair"><span>Requests per 5 minutes</span><span class="legend"><span><i></i>Allowed</span><span><i class="bad"></i>Blocked</span></span></div><svg role="img" aria-label="Allowed and blocked requests over the past hour, peak ${max} per interval" class="plot" viewBox="0 0 360 92" preserveAspectRatio="none">${grid}${bars}</svg><div class="axis"><span>${time(b[0].start)}</span><span>${time(b[5].start)}</span><span>${time(b[11].start)}</span></div>`;
  }
  function ring() {
    const n = state.health.score;
    return `<div class="healthbody"><div class="ring"><svg viewBox="0 0 100 100" role="img" aria-label="${n} out of 100"><circle cx="50" cy="50" r="42" fill="none" stroke="var(--border)" stroke-width="7"/><circle cx="50" cy="50" r="42" fill="none" stroke="var(--teal)" stroke-linecap="round" stroke-width="7" pathLength="100" stroke-dasharray="${n} 100"/></svg><strong>${n}</strong></div><div><b>Configuration score</b><p>${state.health.checks.filter((c) => c.ok).length} of ${state.health.checks.length} checks evidenced</p>${go("shield", "Inspect deductions →")}</div></div>`;
  }
  function usage() {
    const u = state.usage,
      l = state.policy.limits;
    return (
      kv("Daily requests", u.requests + " / " + l.daily) +
      bar(u.requests, l.daily) +
      kv("Simulated cost units", u.units + " / " + l.budget) +
      bar(u.units, l.budget)
    );
  }
  const previewNote =
    "This is a recorded run. Start the local dashboard to change broker settings.";
  function overview() {
    const s = state;
    return (
      title(
        "Security overview",
        "Credential use and policy decisions for " + s.project + ".",
        recorded
          ? ""
          : btn(
              s.locked ? "resume" : "lockdown",
              s.locked ? "Resume broker" : "Emergency lockdown",
              "danger",
            ),
      ) +
      `<div class="stats">${metric("Protected references", s.refs.filter((r) => r.enabled).length, s.projects.length + " configured project" + (s.projects.length === 1 ? "" : "s"), "vault")}${metric("Active sessions", s.counts.active, "Current project", "agents")}${metric("Allowed requests", s.counts.allowed, "Admitted by policy", "shield")}${metric("Blocked requests", s.counts.blocked, "Policy and session denials", "alert")}</div><div class="grid">${panel("Broker traffic", chart(), "<small>Last 60 min</small>")}${panel("Security health", ring(), tag("0–100", "neutral"))}</div><div class="grid">${panel("Recent activity", events(s.events, 5), go("activity", "View timeline →"))}${panel("Budget firewall", usage() + go("budget", "View limits →"), tag("UTC day", "neutral"))}</div><div class="detail">${panel("Recent alerts", events(s.alerts, 3), go("alert", "All alerts →"))}</div>`
    );
  }
  function render() {
    nav();
    $("crumb").textContent = pages[page];
    $("main").className = "";
    if (!state) return login();
    document.body.classList.remove("signed-out");
    $("sign-out").hidden = recorded;
    $("project").innerHTML = state.projects
      .map(
        (p) =>
          `<option ${p.id === state.project ? "selected" : ""}>${esc(p.id)}</option>`,
      )
      .join("");
    $("project").disabled = recorded || !state.projects.length;
    if (!state.project) {
      $("main").innerHTML = title(
        "No protected projects",
        "Run envshield demo for a synthetic workspace, or protect an existing project.",
      );
      return;
    }
    const s = state,
      admin = !recorded,
      l = s.policy.limits;
    let content = "";
    switch (page) {
      case "overview":
        content = overview();
        break;
      case "activity":
        content =
          title(
            "Activity timeline",
            "Inspect sanitized broker events. All times are local.",
            btn("export-audit", "Export events"),
          ) +
          panel(
            "Event history",
            '<div class="filters"><input id="filter" aria-label="Filter events" placeholder="Filter by operation, session, reason…" value="' +
              esc(filter) +
              '"></div><div id="eventrows"></div>',
          );
        break;
      case "vault":
        content =
          title(
            "Secret vault",
            "References resolve only inside an approved broker operation.",
          ) +
          panel(
            "Protected references",
            table(
              ["Reference", "State", "Control"],
              s.refs.map((r) => [
                esc(r.reference),
                tag(r.enabled ? "Enabled" : "Disabled", r.enabled ? "" : "bad"),
                admin
                  ? btn(
                      r.enabled ? "disable" : "enable",
                      r.enabled ? "Disable" : "Enable",
                      "",
                      r.reference.split("/").pop(),
                    )
                  : "—",
              ]),
            ),
          ) +
          `<div class="detail">${panel("Add or rotate a credential", pre("envshield add NAME --input /private/path/value --project " + s.project + "\nenvshield rotate NAME --input /private/path/value --project " + s.project) + '<p class="hint">The input file must be owner-only. Rotation updates the local vault. Rotate the provider credential separately.</p>')}</div>`;
        break;
      case "projects":
        content =
          title(
            "Protected projects",
            "Each project owns its approved policy, references and daily budget.",
          ) +
          panel(
            "Project inventory",
            table(
              ["Project", "Approved revision"],
              s.projects.map((p) => [esc(p.id), esc(p.revision)]),
            ),
          ) +
          `<div class="detail">${panel("Preview a migration", pre("envshield protect ./my-project --dry-run"))}</div>`;
        break;
      case "agents":
        content =
          title(
            "Agent sessions",
            "Sessions are task-scoped and expire automatically.",
          ) +
          panel(
            "Session inventory",
            table(
              ["Agent", "Session", "Expires", "Requests", "State", ""],
              s.sessions.map((r) => [
                esc(r.agent),
                esc(r.id.slice(0, 8)),
                esc(date(r.expires)),
                r.used + " / " + r.cap,
                tag(r.state, r.state === "active" ? "" : "neutral"),
                admin && r.state === "active"
                  ? btn("revoke", "Revoke", "danger", r.id)
                  : "—",
              ]),
            ),
          );
        if (admin && !Object.values(s.policy.agents).some(ops => ops.length)) {
          content += panel("No approved operations", go("policy", "Review access policies →"));
          break;
        }
        if (admin)
          content += `<div class="detail">${panel(
            "Issue a task grant",
            `<div class="actions"><label class="field">Approved agent<select id="agent-name">${Object.keys(
              s.policy.agents,
            )
              .filter(a => s.policy.agents[a].length)
              .map((a) => `<option>${esc(a)}</option>`)
              .join(
                "",
              )}</select></label><label class="field">Operation<select id="grant-scope"></select></label><label class="field">Minutes<input id="minutes" type="number" min="1" max="${l.minutes}" value="${Math.min(5, l.minutes)}"></label><label class="field">Request cap<input id="cap" type="number" min="1" max="${l.requests}" value="${Math.min(2, l.requests)}"></label></div>${btn("grant", "Issue session", "primary")}<div id="grant-result"></div>`,
          )}</div>`;
        break;
      case "policy":
        content =
          title(
            "Access policies",
            "Review inferred permissions, compare revisions and approve a specific scope.",
          ) +
          panel(
            "Manifest · revision " + s.revision,
            admin
              ? `<label class="field">Candidate manifest<textarea id="candidate" spellcheck="false">${esc(candidate || JSON.stringify(s.policy, null, 2))}</textarea></label><div class="actions">${btn("compile", "Infer permissions")}${btn("shadow", "Simulate candidate")}${btn("approve", "Approve revision", "primary")}</div><div id="comparison"></div>`
              : pre(s.policy),
          ) +
          `<div class="detail">${panel(
            "Approval history",
            table(
              ["Revision", "Agents", "Operations"],
              s.history.map((r) => [
                r.revision,
                esc(Object.keys(r.policy.agents).join(", ")),
                esc(Object.values(r.policy.agents).flat().join(", ")),
              ]),
            ),
          )}</div>`;
        break;
      case "budget":
        content =
          title(
            "Usage & budgets",
            "Hard request quotas count admitted calls, including failed upstream calls.",
          ) +
          `<div class="sections">${panel("Daily allocation", usage())}${panel("Session limits", kv("Max requests", l.requests) + bar(s.usage.requests, l.daily) + kv("Requests per minute", l.perMinute) + kv("Maximum lifetime", l.minutes + " min"))}</div><div class="detail">${panel("Pricing model", "<p>Each admitted mock payment costs 2 simulated units. Orders and GitHub lookups cost 0 units. Each operation counts toward the request limit.</p>" + go("policy", "Review budget policy →"))}</div>`;
        break;
      case "database":
        content =
          title(
            "Database gateway",
            "Each operation uses a fixed query. Agents cannot submit SQL.",
          ) +
          panel(
            "Synthetic orders · SQLite",
            pre("SELECT id, status FROM orders ORDER BY id LIMIT ?") +
              table(
                ["Operation", "Rows", "Database access", "Deadline"],
                [["orders.list", "1–5", "Read only", "2 seconds"]],
              ) +
              go("policy", "Inspect agent grants →"),
          );
        content += '<div class="detail">' + connectorPanel(s, "Queue summary · MySQL",
          "mysql.queue_summary", "Returns the waiting count and average elapsed wait in minutes. The broker needs a private MySQL socket and a read-only view named envshield_waiting.") + "</div>";
        break;
      case "alert":
        content =
          title(
            "Alerts & canaries",
            "Observed denials, quota thresholds and monitored decoy submissions.",
          ) +
          `<div class="grid">${panel("Recent alerts", events(s.alerts, 20))}${panel("Project canary", `<p class="hint">Synthetic decoy</p>${pre(s.canary.reference)}${pre(s.canary.decoy)}${kv("On submission", s.policy.canaryAction)}<p class="hint">Triggers in the reference and permission lookup fields. Offline file reads are unobservable.</p>`)}</div>`;
        break;
      case "shield":
        content =
          title(
            "Security health",
            "Each deduction is tied to a check and a change you can make.",
          ) +
          panel(
            "Configuration checks",
            ring() +
              table(
                ["Check", "Weight", "Evidence", "Follow-up"],
                s.health.checks.map((c) => [
                  esc(c.label),
                  c.weight,
                  tag(c.ok ? "Evidenced" : "Open", c.ok ? "" : "warn"),
                  esc(c.ok ? "—" : c.action),
                ]),
              ),
          );
        break;
      case "test": {
        const r = s.report;
        content =
          title(
            "Verification lab",
            "Defensive control checks run against fresh synthetic fixtures.",
            admin ? btn("verify", "Run verification", "primary") : "",
          ) +
          panel(
            "Security verification",
            r
              ? `<div class="actions">${tag(r.checks.filter((c) => c.status === "PASS").length + " / " + r.checks.length + " passed")}<span class="meta">${esc(date(r.generatedAt))} · ${esc(r.platform)}</span>${btn("export-report", "Download report")}</div>` +
                  table(
                    ["Category", "Result", "Observed outcome", "Control"],
                    r.checks.map((c) => [
                      esc(c.category),
                      tag(c.status, c.status === "PASS" ? "" : "bad"),
                      esc(c.actual),
                      esc(c.control),
                    ]),
                  ) +
                  `<p class="hint">${esc(r.unverified.join(" · "))}</p>`
              : empty("Run the verification suite to record results."),
          );
        break;
      }
      case "code":
        content =
          title(
            "Agent integrations",
            "Use a task-scoped session file with an MCP client or the isolated workload runner.",
          ) +
          `<div class="sections">${panel("MCP · standard I/O", pre("envshield mcp --session /private/agent.session") + '<p class="hint">Start the broker first. Configure the client with an absolute trusted executable path. A host editor needs its own OS boundary.</p>')}${panel("Isolated local task", pre("envshield run examples/task.wasm \\\n  --session /private/agent.session") + '<p class="hint">The numeric WebAssembly module has no host imports. Its approved operations run in the broker.</p>')}</div>`;
        content += applePanel(s.appleCheck);
        content += '<div class="detail sections">' +
          connectorPanel(s, "MySQL", "mysql.queue_summary",
            "Read two queue metrics from a local view. Key availability does not test the database connection.") +
          connectorPanel(s, "Razorpay", "razorpay.status",
            "Look up one payment by ID. Only the status is returned. Keys are checked locally.") + "</div>";
        break;
      case "settings":
        content =
          title(
            "Broker settings",
            "Administrator controls apply to every project in this broker.",
          ) +
          panel(
            "Emergency access control",
            kv("Broker state", s.locked ? "Locked" : "Accepting grants") +
              '<p class="hint">Lockdown revokes active sessions. Completed work and requests already sent upstream can have lasting effects.</p>' +
              (admin
                ? btn(
                    s.locked ? "resume" : "lockdown",
                    s.locked ? "Resume broker" : "Lock down all projects",
                    "danger",
                  )
                : empty(previewNote)),
          ) +
          `<div class="sections">${checkpointPanel(s.checkpointLog)}${panel("Appearance", btn("theme", "Switch color theme"))}</div>`;
        break;
    }
    $("main").innerHTML = content;
    if ($("grant-scope")) updateOperations();
    if (page === "activity") filterRows();
  }
  function filterRows() {
    const rows = state.events.filter((e) =>
      JSON.stringify(e).toLowerCase().includes(filter.toLowerCase()),
    );
    $("eventrows").innerHTML = events(rows, 200);
  }
  function download(name, obj) {
    const u = URL.createObjectURL(
      new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = u;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  function theme() {
    const t =
      document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem("envshield-theme", t);
    } catch {}
  }
  try {
    document.documentElement.dataset.theme =
      localStorage.getItem("envshield-theme") || "dark";
  } catch {}
  $("theme").onclick = theme;
  $("sign-out").onclick = () => window.location.reload();
  $("menu").onclick = () => document.body.classList.toggle("menu-open");
  document.addEventListener("input", (e) => {
    if (e.target.id === "filter") {
      filter = e.target.value;
      filterRows();
    }
    if (e.target.id === "candidate") candidate = e.target.value;
  });
  document.addEventListener("change", async (e) => {
    try {
      if (e.target.id === "agent-name") updateOperations();
      if (e.target.id === "ticket") {
        const f = e.target.files[0];
        if (!f) return;
        e.target.disabled = true;
        if (!f.name.endsWith(".ticket") || f.size > 128)
          throw Error("Select the .ticket file shown in Terminal.");
        const value = (await f.text()).trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(value))
          throw Error("Invalid ticket. Choose the file from the current launcher window.");
        ticket = value;
        await refresh();
        render();
      }
      if (e.target.id === "project") {
        candidate = "";
        await refresh(e.target.value);
        render();
      }
    } catch (err) {
      login(err.message);
    }
  });
  document.addEventListener("click", async (e) => {
    const target = e.target.closest("[data-action]");
    if (!target) return;
    const a = target.dataset.action,
      v = target.dataset.value;
    if (a === "go") {
      page = v;
      document.body.classList.remove("menu-open");
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (a === "theme") return theme();
    if (a === "export-report")
      return download("envshield-verification.json", state.report);
    if (a === "export-audit")
      return download(
        "envshield-events.json",
        state.events.filter((e) =>
          JSON.stringify(e).toLowerCase().includes(filter.toLowerCase()),
        ),
      );
    if (recorded || !ticket || busy) return;
    try {
      busy = true;
      target.disabled = true;
      const body = { action: a, project: state.project };
      if (a === "verify") {
        target.textContent = "Running checks…";
      }
      if (a === "approve" || a === "shadow") {
        body.policy = JSON.parse($("candidate").value);
        body.expected = state.revision;
      }
      if (a === "grant") {
        body.agent = $("agent-name").value;
        const scope = $("grant-scope").value;
        body.ops = scope === "*" ? state.policy.agents[body.agent] : [scope];
        body.minutes = Number($("minutes").value);
        body.cap = Number($("cap").value);
      }
      if (a === "enable" || a === "disable") body.name = v;
      if (a === "revoke") body.session = v;
      const prompt = {
        lockdown:
          "Revoke all sessions and stop admissions across every project?",
        resume: "Allow new session grants? Previous sessions stay revoked.",
        approve:
          "Install this manifest and revoke existing sessions for the project?",
        disable: "Disable future use of this reference?",
        revoke: "Revoke this task session?",
      };
      if (prompt[a] && !(await confirmAction("Confirm change", prompt[a])))
        return;
      const r = await api("/api/admin", body);
      if (a === "compile") {
        candidate = JSON.stringify(r, null, 2);
        $("candidate").value = candidate;
        toast("Candidate generated. Review before approval.");
        return;
      }
      if (a === "shadow") {
        $("comparison").innerHTML = pre(r);
        return;
      }
      if (a === "approve") candidate = "";
      await refresh(state.project);
      render();
      if (a === "grant")
        $("grant-result").innerHTML = pre("Session file: " + r.file + "\nAllowed: " + body.ops.join(", ")) +
          '<p class="hint">Keep this session private. Use its path with the backend client or MCP bridge.</p>';
      toast(a === "verify" ? "Verification complete." : "Broker updated.");
    } catch (err) {
      toast(err.message);
    } finally {
      busy = false;
      target.disabled = false;
    }
  });
  render();
  if (!recorded)
    setInterval(async () => {
      if (
        state &&
        ticket &&
        !busy &&
        !document.hidden &&
        ["overview", "activity", "alert", "code"].includes(page) &&
        document.activeElement?.id !== "filter"
      ) {
        try {
          await refresh(state?.project);
          render();
        } catch (err) {
          toast(err.message);
        }
      }
    }, 10000);
})();

import fs from "node:fs";
import path from "node:path";
import {
  ensure,
  slug,
  keyName,
  newFile,
  readRegular,
  ref,
} from "./common.mjs";
import { manifest, suggestedOperations } from "./policy.mjs";

const sensitive =
  /(?:KEY|TOKEN|SECRET|PASS(?:WORD|WD)?|CREDENTIAL|DATABASE_URL|DSN|CONNECTION_STRING)(?:_|$)/i;
const ignored = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".venv",
  ".envshield-state",
]);
export function inspect(dir, project) {
  ensure(slug(project), "invalid_project");
  const root = fs.realpathSync(dir),
    vars = new Map(),
    files = [];
  let visited = 0;
  function walk(folder, depth) {
    ensure(depth <= 12, "scan_depth_limit");
    for (const ent of fs.readdirSync(folder, { withFileTypes: true })) {
      ensure(++visited < 12000, "scan_size_limit");
      if (ent.isSymbolicLink() || ignored.has(ent.name)) continue;
      const file = path.join(folder, ent.name);
      if (ent.isDirectory()) {
        walk(file, depth + 1);
        continue;
      }
      if (
        !ent.isFile() ||
        !/^\.env(?:\.[\w.-]+)?$/.test(ent.name) ||
        /\.(example|sample|template|references)$/.test(ent.name)
      )
        continue;
      for (const line of readRegular(file).toString().split(/\r?\n/)) {
        if (!line.trim() || line.trimStart().startsWith("#")) continue;
        const m =
          /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(
            line,
          );
        ensure(m, "unsupported_env_syntax");
        if (!sensitive.test(m[1])) continue;
        ensure(keyName(m[1]), "unsupported_variable_name");
        let v = m[2];
        if (/^['"]/.test(v)) {
          const qm = /^(["'])(.*?)\1\s*(?:#.*)?$/.exec(v);
          ensure(qm && !qm[2].includes("\\"), "unsupported_env_syntax");
          v = qm[2];
        } else v = v.replace(/\s+#.*$/, "").trim();
        if (!v || v.startsWith("envshield://")) continue;
        ensure(
          !v.includes("${") && !v.includes("$(") && !v.includes("\\"),
          "unsupported_env_syntax",
        );
        ensure(
          !vars.has(m[1]) || vars.get(m[1]) === v,
          "conflicting_env_values",
        );
        ensure(m[1] !== "MOCK_API_KEY", "reserved_mock_key");
        vars.set(m[1], v);
      }
      files.push(path.relative(root, file));
    }
  }
  walk(root, 0);
  const refs = [...vars.keys()].map((k) => ref(project, k));
  const inferred = suggestedOperations(key => vars.has(key));
  return {
    root,
    vars,
    preview: {
      project,
      files: files.sort(),
      references: refs.sort(),
      inferred,
      reason: inferred.length
        ? "Matching credential names found. Review each operation before approval."
        : "No supported service inferred.",
      outputs: [
        "envshield.json",
        ".env.references",
        "envshield.mcp.example.json",
        ".gitignore",
      ],
    },
    candidate: manifest(project, refs, inferred),
  };
}
function checkOutput(file, data) {
  if (!fs.existsSync(file)) return true;
  ensure(readRegular(file).toString() === data, "output_conflict");
  return false;
}
const gitRules = [
  ".env",
  ".env.*",
  "!.env.example",
  "!.env.references",
  ".envshield-state/",
  "*.session",
  "*.ticket",
  "*.vault",
  "master.key",
];
function ignoreRules(dir) {
  const file = path.join(dir, ".gitignore");
  let existing = "";
  if (fs.existsSync(file)) {
    const s = fs.lstatSync(file);
    ensure(s.isFile() && s.nlink === 1, "unsafe_gitignore");
    existing = readRegular(file).toString();
  }
  const missing = gitRules.filter(
    (line) => !existing.split(/\r?\n/).includes(line),
  );
  return {
    file,
    addition: missing.length
      ? "\n# EnvShield\n" + missing.join("\n") + "\n"
      : "",
  };
}
export function protect(store, scan) {
  const { root, vars, preview, candidate } = scan;
  const outs = [
    [
      path.join(root, "envshield.json"),
      JSON.stringify(candidate, null, 2) + "\n",
    ],
    [
      path.join(root, ".env.references"),
      [...vars.keys()]
        .map((k) => k + "=" + ref(preview.project, k))
        .join("\n") + "\n",
    ],
  ];
  const mcpConfig = {
    mcpServers: {
      envshield: {
        command: "/absolute/trusted/path/to/envshield",
        args: ["mcp", "--session", "/private/agent/session.file"],
      },
    },
  };
  outs.push([
    path.join(root, "envshield.mcp.example.json"),
    JSON.stringify(mcpConfig, null, 2) + "\n",
  ]);
  const pending = outs.filter(([f, d]) => checkOutput(f, d));
  const ig = ignoreRules(root);
  store.transaction(() => {
    store.create(preview.project);
    const recorded = store.one(
      "SELECT directory FROM workspaces WHERE project=?",
      preview.project,
    );
    ensure(
      !recorded || recorded.directory === root,
      "project_directory_conflict",
    );
    store.run(
      "INSERT OR IGNORE INTO workspaces VALUES(?,?)",
      preview.project,
      root,
    );
    for (const [k, v] of vars) {
      const exists = store.one(
        "SELECT 1 FROM secrets WHERE project=? AND name=?",
        preview.project,
        k,
      );
      if (exists) {
        const { value } = store.secret(preview.project, k);
        try {
          ensure(value.equals(Buffer.from(v)), "existing_value_differs");
        } finally {
          value.fill(0);
        }
      } else store.put(preview.project, k, v);
    }
    for (const [f, d] of pending) newFile(f, d);
    if (ig.addition) {
      const fd = fs.openSync(
        ig.file,
        fs.constants.O_CREAT |
          fs.constants.O_APPEND |
          fs.constants.O_WRONLY |
          fs.constants.O_NOFOLLOW,
        0o600,
      );
      try {
        ensure(fs.fstatSync(fd).nlink === 1, "unsafe_gitignore");
        fs.writeFileSync(fd, ig.addition);
      } finally {
        fs.closeSync(fd);
      }
    }
    store.event("project.protected", { project: preview.project });
  });
  return { ...preview, approved: false, sourceFilesRetained: true };
}

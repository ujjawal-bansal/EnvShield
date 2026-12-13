import { queueCredentials, queueResult } from "./mysql.mjs";

// One disposable connection. The administrator supplies a view with one UTC
// queued_at per waiting entry. No patient columns enter the broker.
const summary = `SELECT /*+ MAX_EXECUTION_TIME(2000) */
  COUNT(*) AS waitingCount,
  COUNT(queued_at) AS timestamps,
  COALESCE(ROUND(AVG(GREATEST(0, TIMESTAMPDIFF(SECOND, queued_at, UTC_TIMESTAMP()))) / 60), 0)
    AS averageWaitMinutes
  FROM envshield_waiting`;

async function read() {
  const { default: mysql } = await import("mysql2/promise").catch(() => process.exit(12));
  let dsn = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) dsn += chunk;
  const db = await mysql.createConnection({
    ...queueCredentials(dsn), socketPath: process.argv[2], connectTimeout: 1200,
    multipleStatements: false, flags: "-LOCAL_FILES", supportBigNumbers: true,
  });
  try {
    await db.query("SET time_zone = '+00:00'");
    await db.query("START TRANSACTION READ ONLY");
    const [rows] = await db.execute(summary);
    if (rows.length !== 1 || rows[0].timestamps !== rows[0].waitingCount) throw new Error();
    const { waitingCount, averageWaitMinutes } = rows[0];
    const result = queueResult({ waitingCount, averageWaitMinutes: Number(averageWaitMinutes) });
    await db.query("ROLLBACK");
    process.stdout.write(JSON.stringify(result));
  } finally {
    db.destroy();
  }
}
read().catch(() => { process.exitCode = 1; });

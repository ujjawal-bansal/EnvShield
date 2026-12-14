# Connect an existing Node.js project

This example gives a backend or coding assistant the number of people currently waiting and their average elapsed wait. It uses a fixed MySQL view. You can also grant a separate read-only Razorpay status check.

## 1. Install from GitHub or a local build

Use Node.js 24.10 or later. In a fresh backend project, you can install the public GitHub source archive by its full commit ID. No registry account is required. Keep the resulting package-lock.json so subsequent installs can verify the same archive.

```sh
npm install --ignore-scripts --save-exact "https://codeload.github.com/ujjawal-bansal/EnvShield/tar.gz/bc72598e77010e72beb0d67992e36365b9799623"
```

For a local installation instead, build the smaller distribution tarball in a trusted EnvShield checkout. If you already have the tarball, skip the build.

```sh
mkdir -p build
npm pack --ignore-scripts --pack-destination build
```

Install that file by its full path in your backend directory.

```sh
npm install --ignore-scripts /absolute/path/to/envshield-local-0.3.0.tgz
```

After either installation, start in a sandbox project with synthetic credentials. Keep the trusted broker installation and state outside any agent-writable tree.

```sh
npx --no-install envshield init --project queuelite
npx --no-install envshield protect --project queuelite
```

The package is named `envshield-local`. Its command is `envshield`. A package with a similar registry name may belong to someone else. The final command previews the current directory without importing values. In a folder named QueueLite with a package.json, you can omit `--project queuelite` for init and protect.

For real workloads, run the CLI from a separate, trusted installation. Use its absolute executable path with the full app directory as the argument to `protect`. Run only the scoped client in an agent account. An agent with the broker owner's system privileges can access the owner's files.

## 2. Choose a connector

### MySQL queue summary

The trusted broker needs `mysql2@3.26.6`. Install the optional driver alongside the broker with `npm install --ignore-scripts --no-save mysql2@3.26.6`. The SDK alone needs no database driver.

Have your database administrator expose a view named `envshield_waiting` in the target database. It must return one non-null UTC timestamp named `queued_at` per currently waiting person. Adapt the source column and waiting-state filter to the actual schema. For a test schema with a table named `queue` and an existing dedicated reader, the example is

```sql
CREATE VIEW queuelite.envshield_waiting AS
SELECT queued_at FROM queuelite.queue WHERE state = 'waiting';

GRANT SELECT ON queuelite.envshield_waiting TO 'es_reader'@'localhost';
```

Use an account with no direct read or write access to patient tables. Review the view owner and scope separately. Each project should see only its own queue. The operation accepts no SQL, filters or patient identifiers. It rounds the average elapsed wait to whole minutes. It returns two zeros for an empty view. This measures elapsed time. Predicting time until service would require a separate model.

The broker reads a single reference named `MYSQL_QUEUE_DSN`. Example with a dummy password for a private test environment

```dotenv
MYSQL_QUEUE_DSN=mysql://es_reader:fixture-only@localhost/queuelite
```

Percent-encode reserved password characters. The format accepts a simple username, a password, literal localhost and one database name. A remote host, port, query string or root account is rejected. Supply the actual Unix socket separately in the trusted broker environment. Its parent must be a real directory with group and other writes disabled. Use a socket and full path controlled by the administrator. Do not change permissions on a shared system directory.

### Razorpay payment status

To check one existing **Test Mode** payment from a trusted checkout, run `npm run verify:razorpay` in an interactive terminal. Enter the test key ID, test secret and payment ID at the hidden prompts, one at a time. Keep these out of command arguments, screenshots, logs and chat. The check rejects live keys and piped input. It performs a single status read through a disposable broker, checks the exhausted quota, revokes the grant and verifies the audit chain. It prints no payment details and removes the temporary store on exit during normal operation. Use a trusted host and private temporary storage. A crash can leave files behind.

This check is optional. Automated tests use synthetic inputs and cannot verify a merchant account.

For a merchant sandbox use the paired key ID and secret in the trusted input. The following strings are placeholders.

```dotenv
RAZORPAY_KEY_ID=rzp_test_REPLACEWITHID
RAZORPAY_KEY_SECRET=REPLACEWITHSECRET
```

The adapter calls [fetch a payment by ID](https://razorpay.com/docs/api/payments/fetch-with-id/) using [Basic authentication](https://razorpay.com/docs/api/authentication/). The single permitted request is a GET. The broker checks the returned payment ID and entity, then projects only the status. The operation has no refund, capture or list endpoint. A grant covers IDs within the credential's account. Enforce user ownership in your backend before making a lookup. Use test keys and a test payment for validation.

## 3. Review and approve the project

Use the same trusted account and broker home for every administrative command. The examples use the CLI defaults. After adding your chosen test settings to a trusted `.env`, preview again, review the proposed permissions and then import.

```sh
npx --no-install envshield protect --project queuelite
npx --no-install envshield protect --project queuelite --apply
npx --no-install envshield validate envshield.json
npx --no-install envshield simulate envshield.json --project queuelite
```

Review `envshield.json` before approving. Remove any operations the agent does not need. For example, set the developer-agent list to just `["mysql.queue_summary"]`. An empty list gives no access. Approval of a new revision revokes previous sessions.

The original `.env` remains on disk. Use a separate clean checkout for the agent. Keep private inputs, backups and grant files out of version control. The generated `.env.references` is an inventory. Existing ORMs cannot use a reference string as a password. For secrets outside the workspace, use `envshield add NAME --project queuelite --input /private/owner-only-file` and review the output of `envshield compile --project queuelite`.

For a fresh project at revision zero, run

```sh
npx --no-install envshield approve envshield.json --project queuelite --revision 0
export ENVSHIELD_MYSQL_SOCKET=/absolute/private/path/mysql.sock
npx --no-install envshield dashboard --port 4317
```

Omit the socket variable for a payment-only broker. Keep this terminal running. Open http://127.0.0.1:4317 and select the private dashboard ticket printed in Terminal. Under **Agent sessions**, select the approved operation, duration and request limit. Alternatively, in a second trusted terminal run

```sh
npx --no-install envshield grant --project queuelite --minutes 5 --cap 2 --ops mysql.queue_summary
```

Use `--ops razorpay.status` for a payment-only task. The issued session file is a temporary credential. Give it only to the intended client, using an owner-only file under its OS identity. Use separate grants for separate tasks.

## 4. Run the Node.js client or an MCP agent

The package exports an ESM client and TypeScript declarations. In server-side code, configure `ENVSHIELD_SESSION_FILE` with the absolute private grant path. Set `ENVSHIELD_PORT` if you use a port other than 4317. Keep the session out of browser bundles and logs.

```js
import { createEnvShieldClient } from "envshield-local";

const client = createEnvShieldClient();
const { waitingCount, averageWaitMinutes } = await client.queueSummary();
console.log({ waitingCount, averageWaitMinutes });
```

A task with the separate Razorpay permission calls `await client.razorpayPaymentStatus(paymentId)`. The client also provides `githubRateLimit()`, `githubIdentity()` and `sessionStatus()`. A client retains the original grant. Recreate it with a fresh session after expiry or revocation. This is a bounded development task, not an automatic unlimited renewal service.

To configure an MCP client from the trusted installation, run the following command under the identity that owns the session file. Review the generated JSON before using it in a client that supports `mcpServers`.

```sh
envshield mcp-config --session /absolute/private/task.session --port 4317
```

The JSON contains executable and session paths. It excludes the bearer. Keep it in private user settings. For other formats, use the command and arguments in the [client setup guide](INTEGRATIONS.md#stdio-mcp). A sample prompt is “Use mysql_queue_summary to tell me how many people are waiting and how long they have already waited on average.”

Review **Activity timeline** and revoke the grant under **Agent sessions** when done. The dashboard shows local bindings and approved agent names. A successful call is needed to verify connectivity.

## Reproduce the tests

From the source checkout, run `npm test` and `npm run test:host`. With the optional driver installed and `mysqld` on PATH, `npm run test:mysql` creates a disposable, socket-only MySQL instance, exercises a view-only account and cleans it up. It never connects to an existing database. The Razorpay test uses a private local HTTPS fixture and synthetic keys. See [validation](VALIDATION.md) for the tested scope.

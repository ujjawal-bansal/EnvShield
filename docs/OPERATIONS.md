# Operating EnvShield 0.3 on one trusted host

**Release scope.** This build is a candidate for a supervised single-host pilot. The verified workload is a bounded WebAssembly guest. Native editor isolation, public hosting and shared multi-tenant administration require separate deployment work. Run the broker as a dedicated account, with its installation and private directories inaccessible to agent identities. Running a native editor with the broker owner's shell privileges gives that editor the owner's file access.

## Start on macOS

Extract the entire release folder. Double-click **Start-EnvShield.command** inside it. The launcher defaults to port 4318 and to a fresh, default-deny project in ~/.envshield-v2. Select the private ticket file printed in the terminal at http://127.0.0.1:4318. The standalone CLI retains port 4317 as its default. Pass --port 4318 to request and mcp when using this launcher. The optional ENVSHIELD_PORT and ENVSHIELD_HOME settings override the launcher's defaults.

If Finder hides the state directory, copy the entire path ending in `.ticket` from Terminal. Click **Choose file**, press **Command + Shift + G** in the file picker, paste the path and press Return. Select **Open** if prompted. **Sign out** clears the ticket from the current tab. To retire the ticket for all tabs, stop the broker with Control + C. Restarting it creates a fresh ticket.

For the synthetic workload in that same store, use a second trusted terminal in the release folder.

```sh
ENVSHIELD_HOME="$HOME/.envshield-v2" npm run demo
```

## Key custody

By default, a new database at `/private/path/state` gets an owner-only sibling directory `/private/path/state.keys` containing `master.key`. This keeps the raw key out of a database-directory copy. Both directories still rely on the broker's OS identity. Keep the key on a separately protected volume or supply an owner-only key from your existing secret provisioning process for stronger operational separation.

For an externally provisioned key, set ENVSHIELD_KEY_FILE or use --key-file with the absolute path of a 32-byte binary file before first initialization. Its immediate parent must be owner-only. The path must lie outside the state tree. Supply the same key on every subsequent start. An absent or incorrect key stops startup. The `doctor` command reports the provider, key path when applicable, and schema. Protect recovery copies of the key separately from the backups they unlock.

### macOS Keychain

This option is available in the development checkout. Use a trusted broker terminal with Apple Command Line Tools and a Node installation that includes `include/node/node_api.h`. Build locally under the account that runs the broker. The compiled module stays in the private `build` directory.

For a new store, start with 32 random binary bytes provisioned on a separate protected volume. The example assumes the file and its immediate parent are accessible only to the broker owner. Use a unique alias of 1–40 lowercase letters, digits or hyphens, starting with a letter.

```sh
npm run build:keychain
./bin/envshield.mjs keychain-enroll dev-mac --input /Volumes/Recovery/envshield/master.key
export ENVSHIELD_HOME="$HOME/.envshield-keychain-demo"
export ENVSHIELD_KEYCHAIN=dev-mac
./bin/envshield.mjs init --project local
./bin/envshield.mjs doctor
./Start-EnvShield.command
```

Check that `doctor` returns `keyProvider` equal to `macos-keychain`, a null `keyFile` and true `auditIntegrity`. The alias must be supplied at every start through the trusted launch environment or the CLI option `--keychain dev-mac`. Launch from that terminal when using the exported settings. Keep `ENVSHIELD_KEY_FILE` unset and omit `--key-file`. An explicit Keychain request stops on errors without trying a file.

Enrollment copies the key once. It refuses duplicate aliases and leaves the input untouched. For an existing v2 store, enroll its exact master key, keep its existing home and verify it with `doctor`. Any existing key files remain usable, including the default sibling key if a later launch omits the alias. Keep a protected offline recovery copy, rehearse recovery, and account for those files before relying on Keychain alone. Losing all copies makes the store unrecoverable. Complete a v1 upgrade in file mode first.

### Recover with a Keychain entry

Use `--recovery-keychain dev-mac` in place of `--recovery-key FILE` for either recovery format. The recovery option always identifies the **source** key. A protected file containing the same bytes can recover an archive if the original Mac is unavailable.

- For `restore-state`, follow the [recovery drill](#rehearse-and-restore) using the Keychain recovery option. The restored database remains bound to the original key. Use `--keychain dev-mac` on subsequent commands, including `doctor` and `resume`.
- For `restore`, the preview checks the archive in memory. Applying it opens the destination with its own configured provider and re-encrypts the records. For example, `./bin/envshield.mjs restore project.vault --recovery-keychain dev-mac --home "$target" --keychain new-mac --apply` uses a separately enrolled destination key. Conflicts are checked when applying. Project archives contain no audit checkpoint.

## Upgrade from 0.1

Use a dedicated destination with an existing private parent. The source is opened read-only; the upgrade uses SQLite's backup API so committed WAL pages are included. The broker database is one consistent snapshot. Each synthetic orders database is snapshotted separately. Quiesce writes for a coordinated final cutover when multiple databases are in use.

```sh
./bin/envshield.mjs upgrade-copy /path/to/v1/private-state --home /path/to/new-v2-state
./bin/envshield.mjs doctor --home /path/to/new-v2-state
ENVSHIELD_HOME=/path/to/new-v2-state ./Start-EnvShield.command
```

The command requires a fresh destination and matching fresh sibling key directory. It preserves the source key under separated custody, validates the legacy audit chain, matches policies against recorded approvals, authenticates all copied ciphertext and revokes sessions in the copy. The source's grants and key remain operative on the old installation. At cutover, stop the old broker and issue fresh grants in v2. Changes made after the snapshot belong to the instance that accepted them. Retain one authoritative writer. A failed migration cleans newly allocated paths; existing directories are preserved. An interrupted migration with a .upgrading marker stays closed. Use a fresh destination for a retry.

## Audit checkpoints and recovery

On open, the broker validates its key binding, integrity chain, authenticated audit head and policy records before it opens a listener. The chain scan takes time proportional to the number of recorded events. Each grant or dispatch also authenticates the policy it loads. Normal audit appends advance the authenticated head in the same SQLite transaction.

A self-consistent older copy of the entire database can pass its internal checks. To detect history falling behind a known point, keep an independently protected checkpoint.

```sh
./bin/envshield.mjs checkpoint /private/checkpoints/release-1.json --home /path/to/new-v2-state
./bin/envshield.mjs check-checkpoint /private/checkpoints/release-1.json --home /path/to/new-v2-state
ENVSHIELD_CHECKPOINT=/private/checkpoints/release-1.json ENVSHIELD_HOME=/path/to/new-v2-state ./Start-EnvShield.command
```

Create the checkpoint's parent directory first. Publish each revision under a new filename and retain the latest trusted copy outside the database tree. Set ENVSHIELD_CHECKPOINT in the trusted launcher. A missing, altered, foreign or unreached checkpoint blocks opening the broker through that launcher. This protects the recorded prefix. Rollback of changes after the most recent checkpoint remains possible. The operator must protect the checkpoint and its configuration from the same party able to restore the database.

### Keep a checkpoint on paper

For a manual check when a separate storage account is unavailable, run these commands from a trusted installation with the same home, key provider and checkpoint settings as the running broker. If you use the default Mac launcher, first set `ENVSHIELD_HOME="$HOME/.envshield-v2"` with `export`. Use your actual home for a custom launcher.

1. Run `./bin/envshield.mjs checkpoint-receipt` in a private Terminal. Copy the entire ES1 line onto paper and add the date. Keep it away from the broker. Avoid screenshots, shell logs and chat.
2. Run `./bin/envshield.mjs check-receipt` and retype the code at the hidden prompt. Use the newest independently kept code before trusting a recovered store.
3. Read `throughEvent` and `laterEvents`. For example, a receipt for event 19 checked at event 21 authenticates the history through 19. The two later events are outside that receipt. Keep the earlier copy until the new one verifies.

The code holds the event number and the full authentication tag of an existing v1 checkpoint. The verifier reconstructs its other fields from the verified database. It rejects a different history, an event that the database has not reached or a mistyped code. Stop and investigate any mismatch before continuing. The commands check configured checkpoints and refuse a lagging local log without advancing it.

For a private transfer file use `checkpoint-receipt --out /private/path/demo.receipt` and `check-receipt --input /private/path/demo.receipt`. Use a new filename outside any project or synced folder. The input must be owner-only. A file kept alongside the broker can be rolled back with it.

This manual check cannot replace a backup, a recovery key or continuous retention. It does not enforce startup policy or satisfy `check-retention`. A trusted installation and an independently kept latest code are required. Changes outside the signed audit history need the full recovery comparison.

### Automatic checkpoints

Use this option to detect a database restored behind a retained audit event. Start with an existing, verified v2 store and a fresh log file. Keep the log on separately protected storage outside the database directory, the key directory and the agent checkout. The example uses a private local directory for a rehearsal. For deployment, arrange independent retention and protect the launcher configuration. The broker account can modify ordinary files it owns.

Run these commands from the trusted checkout. Replace the example home with your actual broker home. For a first initialization, leave `ENVSHIELD_CHECKPOINT_LOG` unset. If you already have a trusted manual checkpoint, pass `--checkpoint FILE` to `init-checkpoint-log` to verify it before creating the log.

```sh
export ENVSHIELD_HOME="$HOME/.envshield-v2"
mkdir -p -m 700 "$HOME/envshield-checkpoints"
log="$HOME/envshield-checkpoints/broker.checkpoints.jsonl"
./bin/envshield.mjs init-checkpoint-log "$log"
export ENVSHIELD_CHECKPOINT_LOG="$log"
./bin/envshield.mjs doctor
./Start-EnvShield.command
```

The initialization command refuses to overwrite an existing file. Use `ENVSHIELD_CHECKPOINT_LOG` or `--checkpoint-log FILE` for **every writer and restart**. Use a single checkpoint source per invocation. If moving from `ENVSHIELD_CHECKPOINT`, remove the old setting after successful initialization and before selecting the log. Launch from the configured terminal. Finder launches can have a different environment.

In **Settings → Automatic checkpoints**, compare the last checkpoint with the latest audit event across all projects. The same counts appear as `checkpointLog.throughEvent` and `currentEvent` in `doctor`. A null `checkpointLog` means automatic publication is off for that process. A current status confirms the event match. Check storage retention separately.

Each line authenticates a store identifier, an event number, the audit signature and the previous checkpoint tag. One line can cover multiple events. Startup checks the chain and the matching database prefix. A configured writer appends and syncs a new line after an audited commit. Concurrent processes must use the same SQLite database and the same log. The log grows with activity. Monitor available space and retain archived copies independently.

| Condition | Operator action |
|---|---|
| Missing, incomplete, altered or mismatched log | Stop writers. Recover the trusted file and confirm that it belongs to this database. Preserve all copies for diagnosis. Starting a replacement log would discard the previous rollback evidence. |
| `checkpoint_publication_failed_after_commit` | A database change already committed. Check the audit trail and external service before retrying. Restore storage access and restart the broker with the trusted log. The running broker blocks new grants and agent work. Emergency lockdown and revocation can still commit locally. |
| `restore-state` rejects an older backup | Find a current snapshot covering the latest protected event. Review intervening changes and revocations before any recovery from older media. |

For full-state backup and recovery, use the configured log in place of the manual `--checkpoint` option in the examples below. Both restore modes verify the log without publishing the staged restore event. Stop the previous writer before opening the recovered broker against that log. The first verified start publishes the new audit head. Never point two independent database copies at one live log.

### Separate account retention

This option keeps a signed checkpoint readable by the broker and writable only by a different OS account. It complements the automatic local log. The custodian retains one numbered file per captured event. Retention advances when the separate transfer job runs. Choose a cadence based on how much recent history you can afford to lose. Review the [two-account CI drill](../integration/retention.test.mjs) before deployment.

1. Set up automatic checkpoints on the verified source store. Keep the broker installation and launcher configuration under independent administrative control. Use two unprivileged accounts. The custodian must have no access to broker state or key material. The broker must have no ability to impersonate the custodian or change its code.
2. Give the accounts a dedicated group for read access to the retained files. Use a fresh directory per store, for example `/srv/envshield-retained/demo`. Its owner is the custodian, its group is the dedicated group and its mode is `0750`. Use that group as the publisher's effective group. Use a canonical absolute path without symlinks. All ancestors must belong to root or the custodian and exclude group and other writes. The broker checks its write access along the entire path. Use a POSIX filesystem with hard links and directory sync support.
3. Transfer the first record through a trusted supervisor. The example below runs on Linux from an administrator-controlled job with two separately configured identities. Adjust the paths to the installation. Both executables and the supervisor configuration must be outside either account's writable directories. The broker has no permission to run the supervisor. Keep agent shells out of both accounts.

```bash
set -euo pipefail
app=/opt/envshield
broker=(/usr/sbin/runuser -u es-broker -- /usr/bin/node "$app/bin/envshield.mjs")
receiver=(/usr/sbin/runuser -u es-keeper -g es-readers -- /usr/bin/node "$app/bin/retain-checkpoint.mjs")
config=(--home /srv/es-private/state --checkpoint-log /srv/es-private/logs/broker.checkpoints.jsonl)
retained=/srv/envshield-retained/demo

# First verified capture only. The receiver prints the event number and whether it added a file.
"${broker[@]}" export-checkpoint "${config[@]}" | "${receiver[@]}" "$retained"
"${broker[@]}" doctor "${config[@]}" --retained-dir "$retained"
```

4. Set `ENVSHIELD_RETAINED_DIR` alongside `ENVSHIELD_CHECKPOINT_LOG` on every broker invocation, including backup and restore. Alternatively, provide both CLI options. For subsequent captures use the same supervisor with the retained directory **also supplied to the exporter**. This checks the previous retained event before creating the next one.

```bash
"${broker[@]}" export-checkpoint "${config[@]}" --retained-dir "$retained" | "${receiver[@]}" "$retained"
"${broker[@]}" check-retention "${config[@]}" --retained-dir "$retained"
```

The pipe carries only the store identifier, event number, signature, format version and tag. Keep these records private. The receiver validates the format, checks the store against the previous entry and rejects decreasing event numbers or conflicting duplicates. It publishes complete files with mode `0440`. Repeating an identical transfer is harmless. Only the broker can authenticate the HMAC. Verify the first capture out of band against a known good source.

Monitor the exit code of `check-retention` after a transfer and before a deployment. Run it as the broker account. It checks the audit and both checkpoint positions without publishing a checkpoint. Success prints only the three event numbers. Missing custody, unsafe permissions, a history mismatch or either log falling behind returns a nonzero exit code. If a new event arrived during transfer, repeat the capture or pause writes for an exact comparison. Investigate integrity and access errors before retrying. A successful point-in-time check cannot establish backup durability or administrative independence.

Check `checkpointLog.retainedThroughEvent` alongside `throughEvent` and `currentEvent`. **Current locally** means no custodian directory was supplied. **Retention behind** means the local audit has advanced beyond the retained checkpoint. A lagging but valid prefix allows work to continue. Events after that prefix rely on the local log until the next transfer. A missing, unsafe or mismatched configured directory prevents startup and new grants. A running broker can still commit emergency lockdown and revocation locally.

Keep a single publisher. The broker scans numbered filenames and verifies the highest event on each log check. Monitor directory size and publication latency. Avoid files unrelated to the store. Preserve all evidence on a failure and reconcile the independently protected latest record before resuming. A missing latest file across restarts cannot be detected if the custodian itself was rolled back. Protect the storage volume and its backups separately.

To reproduce the isolated Linux drill with Docker from the repository root, run the following commands. They use a temporary filesystem in the container and leave the host's accounts unchanged.

```sh
docker build -f integration/retention.Containerfile -t envshield-retention:local .
docker run --rm --network none --read-only --cap-drop ALL \
  --cap-add SETUID --cap-add SETGID --cap-add CHOWN \
  --tmpfs /drill:rw,noexec,nosuid,nodev,mode=0755,size=32m envshield-retention:local
```

## Recover all broker projects

Use `backup-state` for an encrypted snapshot of the open broker database. Use `backup` for a single project's credential records. Each format has its own restore command.

| In the broker snapshot | Handled separately |
|---|---|
| All projects, encrypted credentials, enabled flags, approved policies, revision history, usage records, session records and signed audit events | Master key, private grants, browser tickets, verification reports, local project files and separate orders databases |

The examples assume the default Mac launcher home. Set `source_home` to the actual store before taking a snapshot. Create separate protected directories for backups and independently retained checkpoints. Use a new filename for every run. Keep the recovery key under separate control.

```sh
source_home="$HOME/.envshield-v2"
archive="$HOME/envshield-backups/broker-001.vault"
anchor="$HOME/envshield-checkpoints/broker-001.json"
mkdir -p -m 700 "$HOME/envshield-backups" "$HOME/envshield-checkpoints"
./bin/envshield.mjs checkpoint "$anchor" --home "$source_home"
./bin/envshield.mjs backup-state "$archive" --home "$source_home" --checkpoint "$anchor"
```

The SQLite backup includes committed changes in the write-ahead log. A continuously busy writer can delay the copy. For a final cutover, pause writes and coordinate separate application database backups. The snapshot is limited to 64 MiB before encryption because this implementation processes the whole image in memory. Use a private POSIX filesystem supporting hard links. The command refuses to replace an existing file or publish inside the database or key directory.

### Compare a backup with the current broker

Use `check-recovery` after taking an encrypted state backup. Run it from a trusted account with an explicit source home. For a coordinated check, pause writes, publish the latest [custodian checkpoint](#separate-account-retention) and keep writes paused through the comparison.

```sh
./bin/envshield.mjs check-recovery "$archive" \
  --home "$source_home" --recovery-key "$recovery_key" \
  --checkpoint-log "$log" --retained-dir "$retained"
```

Set the variables to the existing archive, source directory, private recovery key file, automatic log and custodian directory. For Keychain recovery, use `--recovery-keychain NAME` in place of `--recovery-key FILE`. Supply a single checkpoint source. Leave `ENVSHIELD_CHECKPOINT` unset when using the automatic log.

The command authenticates the archive and checks the temporary database, including disabled credentials. It compares the schema and all nine tables against a single read-only snapshot of the source. This catches differences even if a project was initialized without advancing the event counter. It then locks the temporary copy, checks session revocation and workspace removal, verifies the resulting audit history and deletes that copy. The source stays in its original state. Only a point-in-time match is established. Independent application databases, offline key availability and storage durability need their own checks.

| Result | Meaning |
|---|---|
| Exit 0 with `scope: separate-account` | The signed log and separately retained event are current and the rehearsal passed. |
| Exit 0 with `scope: local-only` | An explicit `--local-only` rehearsal passed without a separate custodian. The command refuses this flag when a retained directory is configured. |
| `retained_checkpoint_required` or `retained_checkpoint_behind` | No custodian directory was specified or publication is behind. Verify the trusted source and resume the transfer job. |
| `checkpoint_log_behind`, `checkpoint_history_mismatch` or `recovery_state_mismatch` | Preserve existing evidence and compare the source, log and backup timeline before retrying. Normal writes after the snapshot may explain a mismatch. |

Use `--out FILE` for a new owner-only JSON report with the timestamp, scope, event counters and rehearsal results. The report excludes paths, identities, keys and project contents. A nonzero exit must fail any automated check. Keep the report with the exact commit and backup inventory under operator control. This report records a local observation and cannot establish external approval.

For a local rehearsal, omit `--retained-dir` and add `--local-only`. If the source is unavailable or the goal is to recover historical data, use the restore procedure below. `check-recovery` never applies a restore.

### Rehearse and restore

Use the matching original key or a separately protected recovery copy. The file-mode example below assumes the original key is still accessible as an owner-only 32-byte file in an owner-only directory. [Keychain recovery](#recover-with-a-keychain-entry) uses an alias instead. A verification run uses temporary storage and leaves the destination untouched.

```sh
key="$source_home.keys/master.key"
target="$HOME/envshield-restored-001"
./bin/envshield.mjs restore-state "$archive" --recovery-key "$key" --checkpoint "$anchor" --dry-run
```

Review the project and reference counts and `throughEvent`. The checkpoint must belong to the same store and match an event in the snapshot. Always use the latest independently protected checkpoint appropriate to this recovery. Omitting the checkpoint permits an older authentic archive to pass verification.

```sh
./bin/envshield.mjs restore-state "$archive" --recovery-key "$key" --checkpoint "$anchor" --home "$target" --apply
./bin/envshield.mjs doctor --home "$target" --key-file "$key" --checkpoint "$anchor"
```

The applied restore requires an explicit, unused destination. It records a `store.restored` event, removes registrations for old workspace paths, revokes every inherited session and locks all projects. The original broker is unaffected. For file-based recovery, keep using `--key-file` or `ENVSHIELD_KEY_FILE` on every subsequent start. Recovery leaves the key in its original location.

Before resuming, stop the old writer and check the recovered policies, quotas, upstream rotations and revocations since the snapshot. Re-register trusted workspaces on the new host. Recover application databases separately. For the bundled synthetic demo only, `demo-setup` recreates its sample orders. After review, run `./bin/envshield.mjs resume --home "$target" --key-file "$key"` and issue fresh grants. Old session files remain unusable. Keep only one authoritative writer.

## Deployment checks

| Command | Exercises | Delivery status |
|---|---|---|
| npm test | Regression suite, cross-process quotas, startup integrity, copy upgrades, checkpoint rollback, real TLS over a private transport | Passed on macOS arm64 |
| npm run verify | Disposable, credential-free control checks used by the dashboard | Passed |
| npm run test:host | Loopback listener, ticket sign-in, shared CLI and MCP quota, revocation and shutdown | Passed on macOS and Ubuntu. macOS also launches the bundled command twice against one disposable store. |
| npm run test:mcp-clients | [Optional SDK checks](INTEGRATIONS.md#reproduce-the-sdk-tests) for scoped discovery, matching results, quotas and revocation | All three clients passed on macOS and Ubuntu. |
| npm run test:swift | Two Swift tool bindings with fixed inputs, actual MCP messages, quota exhaustion, revocation and audit integrity | Passed locally on macOS arm64. Model selection is a separate optional check. |
| ./Verify-Apple.command | On-device Apple model selects both tools against a disposable synthetic store | [Passed in a local Terminal session](VALIDATION.md#apple-foundation-models) on macOS 27.2.1. Verify on the target Mac before relying on this integration. |
| npm run test:container | Local image, native relay, authorized payment and database task | Passed with Docker on Ubuntu. Podman and Docker Desktop on macOS remain unverified. |
| Claude Code MCP connection check | Installed Claude Code 2.1.326 connected to the packaged stdio server using a temporary local config | Connected; an interactive model-driven task was outside the run |
| Live GitHub quota | One approved `GET /rate_limit` call with a temporary Actions token, followed by grant revocation and audit verification | [Passed on a push to main](https://github.com/ujjawal-bansal/EnvShield/actions/runs/48989615254/job/150680901668). This job runs only on pushes to main. |
| GitHub identity | TLS hostname validation and filtering of `GET /user` responses | Passed with a local TLS fixture. A live identity check needs a separately authorized user credential. |

The optional container check expects the locally built envshield-agent:local image from docs/INTEGRATIONS.md. Set ENVSHIELD_RUNTIME=docker for a local Docker engine. The test uses the broker's normal launcher with image pulls disabled. Review the target runtime's filesystem, process, privilege and networking boundaries independently. [Continuous integration results](https://github.com/ujjawal-bansal/EnvShield/actions/workflows/verify.yml)

Node 24.10+ and a compatible POSIX host are required. The TLS regression uses the local openssl executable to generate ephemeral test certificates. The core uses Node built-ins. Only the optional [MySQL adapter](QUICKSTART.md#mysql-queue-summary) needs mysql2. Review current Node and OS security updates as part of deployment.

[Node SQLite backup API](https://nodejs.org/api/sqlite.html) · [SQLite online backup semantics](https://www.sqlite.org/backup.html) · [OWASP secrets management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)

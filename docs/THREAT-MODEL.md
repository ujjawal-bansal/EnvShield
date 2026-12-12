# Threat model

EnvShield v0.2 mediates individual operations. The developer places provider credentials in a private broker account and delegates a time-limited session. Possession of that session authorizes the operations assigned to it. A session file is sensitive even though it contains no provider key.

## Boundaries

| Actor | Authority | What can cross |
|---|---|---|
| Administrator | Owns the installation, private state directory and policy approvals | Reference metadata, encrypted backups, grants and typed operations |
| Numeric WebAssembly guest | Computes an integer from a step index and a previous result | No imports, memory, WASI, syscalls, file handles, environment or network. An integer selects one of the fixed local operations |
| Native agent in an optional container | Own filesystem and PID namespace, dropped capabilities, no external network, no host mounts | JSON request on stdout and projected response on stdin. The host relay retains the task bearer |
| MCP client | Authority of the account running the editor plus its task bearer | Tool arguments and typed results. The stdio bridge connects to the broker through loopback |
| Broker | Master key, trusted policy, SQLite metadata, TLS and fixed adapters | One named credential goes to the matching approved service |
| Upstream | Receives a credential for its own service | Only explicit enum values and bounded synthetic order rows reach the agent |

The host operating system, installed Node runtime, trusted broker and administrator are inside the trusted computing base. Keep the broker installation outside every agent-writable repository. A host editor with shell access to the same user account can read the key, replace the broker, access browser memory and imitate the administrator. Running that editor with an MCP plugin alone supplies no containment. Use the import-free guest for the demonstrated isolation or independently verify a separate OS identity or VM and network policy. A browser extension with page access can see dashboard capabilities. Run the admin UI in a trusted profile.

## Vault and recovery

- The master key consists of 32 cryptographically random bytes. File mode requires an owner-only file and directory outside the database tree. HKDF-SHA256 derives independent encryption, audit and backup keys. Use full-disk encryption for local device theft. Copying the master key beside the encrypted database onto an untrusted drive defeats this separation.
- The optional macOS module uses the [default file-based Keychain](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains). It adds and reads generic password entries under the fixed service `com.ujjawalbansal.envshield.master.v1`. The broker requests the raw key in process. The trusted Mac account, Node executable, native module and broker code can therefore affect access. This provides no hardware isolation or protection from an agent running as that account. Enrollment leaves the source file intact.
- Each AES-256-GCM record uses a random 96-bit nonce and 128-bit authentication tag. The project and credential name are authenticated associated data. Only synthetic random mock credentials have a stored verifier. Importing a real value under the mock key is refused.
- Decryption is scoped to the trusted operation, verification or backup restoration. Buffers are cleared where practical. JavaScript strings, HTTP header copies, OS buffers, swap and process dumps can retain bytes. This implementation provides no memory-locking or guaranteed erasure.
- Store a recovery copy of the master key on a separate, protected, offline medium. Loss of the key makes the vault unrecoverable. A per-project backup seals the ciphertext inventory, names and enabled flags again. Restoration verifies both layers, refuses conflicts and rolls back on any error. Restore into a fresh broker home and explicitly reapprove policy. An empty backup is valid for a project with no records.
- A broker-state backup seals a SQLite image under a distinct derived key. Its contents include operational metadata such as historical workspace paths and grant hashes. Recovery authenticates the archive before opening SQLite, checks database consistency, verifies the audit chain, current policies and every credential, and optionally checks a separately held checkpoint. Restored sessions are revoked. Restore clears live workspace registrations. Per-host permissions still govern access to temporary database images. The encrypted archive cannot establish the freshness of its own contents or correct unauthorized changes to the source before backup.
- Original dotenv files, previously committed values, editor history, disk snapshots and backups are separate exposures. Protect retains the originals deliberately. Migrate only a trusted, quiescent tree, exercise recovery, and give the agent a separate clean checkout. Revoke any previously exposed provider credential at its issuer. Removing a file from the latest Git commit does not erase old revisions.
- Local secret rotation changes the encrypted binding. Revoke the old key at the provider separately. Lockdown revokes sessions across all projects. Resume permits fresh grants. A completed external action cannot be reversed and an admitted operation may already have reached its destination. A second check withholds results from sessions revoked during work.

## Enforcement

Approved policy lives in private broker storage. Approval uses an expected revision, runs in a write transaction and revokes existing project sessions. The broker checks the project, agent, session operation subset, expiration and exact argument schema before reservation. The agent cannot choose a host, HTTP verb, SQL text, header name, callback URL or redirect destination. The independent service catalog binds each operation to its method, destination, path, credential and projection. An invented operation fails validation.

All metered operations reserve capacity under SQLite BEGIN IMMEDIATE. Reservations cover unsuccessful upstream calls and survive restarts. Daily capacity and simulated spend are shared across a project's sessions using UTC days. Per-minute limits are rolling and per-session. Metadata reads are unmetered. A repeatedly denied or unauthenticated caller can still cause load. Apply host-level resource controls for a hostile multi-user deployment.

The synthetic payment service receives real HTTP on a private full-duplex pipe. There is no routable mock host. The optional GitHub adapter uses one fixed hostname and TLS server name. The two independently approved operations issue GET requests to `/user` or `/rate_limit`. The quota operation reveals aggregate core API activity through the remaining count. Grant it only to agents that need this information. The adapter resolves IPv4, rejects listed nonpublic ranges, connects to the checked address and refuses redirects. System TLS trust and public DNS remain assumptions. The GitHub resolver has a three-second cancellation deadline. No generic connection or external API access is available through the demonstrated guest.

The synthetic DB is separate from broker state. SQLite has filesystem permissions rather than database passwords. The worker opens the database read-only, enables query-only mode, restricts compilation to SELECT and reads of the two named columns, binds an integer limit, checks result values, and runs under a two-second parent deadline. The broker exposes one read template. This integration is for the bundled synthetic orders schema.

## Detection and residual risks

The audit chain authenticates ordered, allowlisted event data. No user-supplied unknown tool, raw request body, bearer or upstream error is logged. Verify the chain using the doctor command. Startup checks the authenticated tail. A complete rollback needs an independently protected checkpoint at or after the missing history to detect it. See the [checkpoint guide](OPERATIONS.md#automatic-checkpoints). Audit exports contain operational metadata, including names, and should be shared accordingly.

Automatic publication appends a signed chain to a separate file. A new broker process verifies the full log. A running process rechecks its last verified line and validates new lines before advancing the checkpoint. Earlier edits to the log may only surface at restart. Protect the log, its retention policy and the launch environment independently. An actor who can roll back both the database and the log together, omit the configuration or use the broker key can defeat this check. The file alone cannot establish independent retention.

SQLite commits before the separate file is synced. A crash between those operations leaves a window in which the newest changes lack an external checkpoint. On a verified restart, the broker can append a newer authentic database head. The log covers audit history, so it cannot detect every possible change to unaudited data. Keep encrypted backups for recovery.

The canary detects exact decoy submissions in the monitored lookup fields. It cannot observe copied files, arbitrary strings sent elsewhere or passive inspection. The default action revokes the submitting session. A canary is synthetic and grants no provider access.

Closed response projections reject unknown status values and ignore all unrecognized fields, including synthetic reflected text. A malicious provider still controls valid enum choices, timing and failure behavior. Do not infer general data-loss prevention, side-channel resistance or formal zero-knowledge proofs.

The local threat fixtures check defensive contracts with inert, synthetic inputs. Host compromise, native sandbox escape, malicious dependencies, arbitrary prompt-injection resistance and general-purpose network containment are outside the evidence. The WebAssembly ABI under test cannot host an arbitrary native coding agent. The container profile is supplied for separate runtime verification. External editors, Windows ACLs and live GitHub use have not been certified.

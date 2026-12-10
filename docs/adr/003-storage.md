# ADR 003 · Local authenticated records and transactional budgets

**Status.** Accepted.

A dependency-free offline installation matters for the demonstration. Node's built-in SQLite and crypto support a private database, AEAD records, revocable session digests and serialized admission counters. An unrelated orders database is opened read-only for the query gateway. A random owner-only master key allows unattended approved operations after initial setup.

The key file is inside the trusted OS boundary. Copying the database and key together does not protect against theft of both. Version 0.2 adds separated key custody and operator-pinned audit checkpoints. Managed KMS and native keychain integration remain future work. The embedded engine limits distributed throughput, while transactionally reserving requests before outbound work prevents concurrent overspending inside a single broker store.

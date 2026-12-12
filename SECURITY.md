# Security

This release is for local engineering evaluation. Use synthetic credentials when validating a new machine or client integration. See [the trust model](docs/THREAT-MODEL.md) and [executed verification](reports/SECURITY-VERIFICATION.md) for the exact evidence.

If you administer a copy and suspect credential exposure, run envshield lockdown, disable affected references, preserve sanitized audit evidence, and rotate affected provider credentials at their issuer. Reissue narrow task sessions only after reviewing the boundary. The project cannot undo work already accepted by an upstream.

For a privately reported defect, use the maintainer's private security advisory channel for the repository in which this project is published. This distribution does not designate a public security email or a hosted service. Share the version, control involved and a minimal synthetic observation. Do not submit active tokens, master keys, original dotenv files or session files.

The [independent review brief](docs/SECURITY-REVIEW.md) identifies the scope, reproducible checks and evidence requested from an external assessor. Independent sign-off is pending.

Only the current engineering release is maintained in this distribution. Dependencies are the installed runtime and OS components. Apply supported Node and OS security updates, and rerun the verification suite after an upgrade.

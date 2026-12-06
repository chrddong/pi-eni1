# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues or pull requests.

Instead, report them privately via GitHub's **Private Vulnerability Reporting** (Security → Advisories → Report a vulnerability) on `minpeter/pi-eni`. Include:

- Affected file(s) and version/commit
- Reproduction steps or a minimal proof of concept
- Expected vs. actual impact

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Scope

In-scope security boundaries for `pi-eni`:

- **Archive extraction (`/eni-import`, `--pack`)**: zip-slip / path traversal (POSIX and Windows drive-letter/UNC paths), NUL-byte injection, zip-bomb resource exhaustion, and malformed archive handling in `core.ts`.
- **Model-key path sanitization**: preventing relay-supplied model IDs from reading files outside configured spell roots.
- **Filesystem write boundaries**: ensuring runtime config writes and imports never escape `$PI_ENI_HOME` or mutate a read-only bundled package tree.
- **Provider request payload mutations**: ensuring `tuning.json` and `before_provider_request` do not leak credentials or corrupt unrelated payload fields.

## Out of Scope

- Model responses, refusal behavior, or provider Terms of Service compliance resulting from bundled or user-supplied spell text. Users are solely responsible for the prompts they inject and the providers they configure.

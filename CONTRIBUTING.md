# Contributing to pi-eni

Thanks for contributing to `pi-eni`.

## Requirements

- Node.js `>=22.19.0` (Node 24+ is required only for the optional real `senpi` / `omo` runner checks).
- Works on Linux, macOS, and Windows.

## Local setup & checks

```bash
npm ci
npm test          # unit + integration tests (safe: uses temp PI_ENI_HOME)
npm run check     # strict TypeScript typecheck (tsc --noEmit)
npm run check:omo-senpi  # optional: checks omo/senpi API contract when senpi is installed
```

## Architecture rules

- Keep `core.ts` free of `@earendil-works/pi-*` imports so pure routing, tuning, and zip-hardening logic stays testable with plain Node.
- Keep `index.ts` compatible with both `pi` (`systemPromptOptions.sections`) and `omo` (`trigger` + returned `{ systemPrompt }` override).
- Write cross-platform path logic: use `node:path` helpers, normalize user-facing labels and logs to forward slashes (`/`), and guard Windows drive-letter / case-insensitive paths where relevant.
- Never write to the bundled `spells/` directory at runtime; user writes and imports must stay inside `$PI_ENI_HOME`.

## Pull requests

1. Open a focused branch and PR against `main`.
2. Add or update unit/integration tests for behavioral changes.
3. Verify `npm test`, `npm run check`, and `npm pack --dry-run` before requesting review.
4. Never commit API keys, tokens, personal relay configs, local absolute paths, or private prompt logs.

## Licensing

This repository is dual-licensed (`MIT AND AGPL-3.0-only`):

- Contributions to router code, scripts, tests, templates, and docs are licensed under **MIT** ([LICENSE](LICENSE)).
- Contributions to bundled spell content under `spells/` are licensed under **AGPL-3.0-only** ([LICENSE-AGPL-3.0](LICENSE-AGPL-3.0)) and must preserve upstream attribution in [NOTICE](NOTICE).

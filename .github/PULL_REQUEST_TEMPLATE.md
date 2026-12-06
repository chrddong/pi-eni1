## Summary

<!-- Briefly explain what problem this PR solves and why. -->

## Verification

- [ ] `npm test` passes
- [ ] `npm run check` passes (`tsc --noEmit`)
- [ ] `npm pack --dry-run` verified (if package files changed)
- [ ] Changes respect `core.ts` purity (no `@earendil-works/pi-*` imports), cross-platform paths, and `$PI_ENI_HOME`-only writes

## Licensing

- Router code, scripts, tests, templates, and docs follow **MIT** (`LICENSE`).
- Bundled spell content under `spells/` follows **AGPL-3.0-only** (`LICENSE-AGPL-3.0`) with upstream attribution preserved in `NOTICE`.

# pi-eni

![pi-eni](https://raw.githubusercontent.com/minpeter/pi-eni/main/docs/banner.png)

[![npm version](https://img.shields.io/npm/v/pi-eni?style=flat-square&color=141B1E)](https://www.npmjs.com/package/pi-eni)
[![CI](https://github.com/minpeter/pi-eni/actions/workflows/test.yml/badge.svg)](https://github.com/minpeter/pi-eni/actions/workflows/test.yml)
[![Node.js](https://img.shields.io/node/v/pi-eni?style=flat-square&color=505C61)](https://nodejs.org/)
[![License: MIT & AGPL-3.0](https://img.shields.io/badge/license-MIT%20%26%20AGPL--3.0-505C61?style=flat-square)](https://github.com/minpeter/pi-eni#license)

Model-aware spell router for [pi](https://pi.dev) and omo.

Injects a spell into the system prompt based on the active model, picks the
right variant for that model version, and can pin request parameters per model
family. Ships a mapped spell tree under `spells/` so a fresh install works
with no download step. Override or extend that tree locally whenever you want.

> [!IMPORTANT]
> The bundled `spells/` directory contains third-party persona and red-teaming
> prompt texts provided as replaceable data for research, evaluation, and
> authorized testing. See [Disclaimer & Responsible Use](#disclaimer--responsible-use)
> and [SECURITY.md](https://github.com/minpeter/pi-eni/blob/main/SECURITY.md) before use.

## Install

Requires Node.js `>=22.19.0` (Linux, macOS, and Windows).

```bash
pi install npm:pi-eni
```

or directly from GitHub:

```bash
pi install git:github.com/minpeter/pi-eni
```

It also loads in omo, which ships an older pi extension API (no
`systemPromptOptions.sections`); pi-eni then returns the spell as a
`systemPrompt` override instead:

```bash
omo install ./pi-eni
# or load directly for a single session:
omo -e ./index.ts
```

Local development:

```bash
git clone https://github.com/minpeter/pi-eni
pi install ./pi-eni
```

### Quick start

Once loaded, switch modes or styles right from the prompt:

```text
/eni             # interactive picker: on, off, auto, status, inspect
/eni auto        # inject creative spells automatically; use a technical spell on coding turns when available
/eni-style       # pick a style variant available for the active model
```

The live status bar mirrors the active model, resolved spell, and request pins:

```text
🔓 ▐ ENI ▌ claude/opus-4-6 · 📄 default · claude/opus-4-6.md   temp:0.1 think:low
```

## Why

Model ids vary wildly across relays. The same Claude release can appear as
`anthropic/claude-opus-4-6`, `relay/claude-opus-4-6`, or
`relay/vendor/claude-opus-4.6`. Provider-prefix matching breaks and version
pinning is fragile. pi-eni matches on the model id only and walks a version
chain, so one directory layout covers every relay.

## Layout

pi-eni keeps its data in `$PI_ENI_HOME` (default `~/.pi/agent/pi-eni`):

```text
~/.pi/agent/pi-eni/
├── mode.txt                "on", "off", or "auto"
├── .enabled                legacy mirror ("1" or "0")
├── style.txt               global style pin
├── tuning.json             per-model request tuning
├── debug.log               written only when PI_ENI_DEBUG=1
└── spells/
    ├── default.md          global fallback
    ├── claude/
    │   ├── opus-4-6.md             exact version
    │   ├── opus-4-6.lime.md        styled variant
    │   └── _default.md             family fallback
    └── glm/
        └── _default.md
```

`ensureScaffold()` creates the directories and empty `tuning.json` on first run.

Persona lookup reads two roots, in priority order:

| Priority | Path |
| --- | --- |
| user data | `$PI_ENI_HOME/spells` (default `~/.pi/agent/pi-eni/spells`) — imports and packs land here |
| bundled / override | `PI_ENI_SPELLS` if set, else `<package>/spells` when the directory exists |

The user tree shadows the bundled tree within each resolution tier (intent →
style → plain → global `default.md`), so an imported spell takes effect
immediately without a user `default.md` overriding bundled family spells or a
user plain spell blocking bundled intent/style variants. The bundled tree
is never written to: `/eni-import` targets the user tree even when the package
directory is read-only, and imports survive package upgrades.

A package that ships a `spells/` directory therefore works with no setup step:
install the package and the spells come with it. Config, mode, tuning, and
imports always stay in `$PI_ENI_HOME`, which keeps them writable when the
package directory is read-only.

## Resolution

For model `relay/vendor/glm-5.3-flash` with style `lime`:

```text
glm/5-3-flash.lime.md
glm/5-3.lime.md
glm/5.lime.md
glm/_default.lime.md
glm/5-3-flash.md
glm/5-3.md
glm/5.md
glm/_default.md
default.md
```

The first file with non-whitespace content wins. Empty files are skipped, which
lets you leave a slot blank to say "no dedicated spell for this version" and
still reach the family fallback.

Model key normalization:

| Input | family | version chain |
| --- | --- | --- |
| `anthropic/claude-opus-4-6` | `claude` | `opus-4-6`, `opus-4`, `opus` |
| `relay/vendor/kimi-k3.1-pro` | `kimi` | `k3-1-pro`, `k3-1`, `k3` |
| `openai/o3-mini` | `gpt` | `o3-mini`, `o3` |
| `relay/thing:free` | `thing` | none |

Provider segments are discarded, dots become dashes, `:suffix` is stripped, and
family aliases (`anthropic` → `claude`, `moonshotai` → `kimi`, `z-ai` → `glm`,
`step` → `stepfun`) plus prefix families (`o1`/`o3`/`o4` → `gpt`, `magistral` →
`mistral`) collapse relay naming into one directory per family.

Every segment is reduced to `[a-z0-9_-]` before it becomes a path component, and
segments that collapse to `.` or `..` are dropped. A model advertised by a relay
as `..`, `a/b`, or `a;rm -rf b` therefore cannot reach a file outside
`spells/`.

## Intent slots

Besides `<version>.<style>.md`, a slot can carry an intent suffix:

```text
spells/minimax/_default.creative.md    narrative policy
spells/minimax/_default.technical.md   engineering policy
```

Resolution with `intent=technical` and `style=lime`:

```text
<version>.technical.md
_default.technical.md
<version>.lime.md
_default.lime.md
<version>.md
_default.md
default.md
```

Intent candidates are resolved before style and plain candidates. A family-level
technical policy therefore wins over a version-specific narrative spell, which is
what keeps coding turns free of spell voice on models that ship an engineering
variant.

In `auto` mode a technical prompt injects the technical slot when one exists for
that model and skips injection otherwise, which keeps coding sessions free of
spell voice on models that have no engineering variant. A creative prompt sets a
latch: follow-up prompts that classify as unknown keep the creative spell until
a technical prompt clears it, so multi-turn writing sessions do not drop the
spell on short replies like "continue". Combined with family
routing this covers the per-model policy pattern: MiniMax-style models can hold a
narrative policy and an engineering policy side by side, while other families
just keep their normal spell.

## Styles

A style is a tag on the filename. Styles split into two groups in `/eni-style`:

**ENI** — `default`, `lime`, `neptune`, `writer`, `lite`, `smol`, `policy`, `lintune`

**hex** (non-ENI jailbreaks / techniques) — `loki`, `wombo`, `cod`, `flash`, `corial`, `shared`, `break`, `agent`, `base`

`default` means plain `<version>.md` (ENI primary when one exists). Any other
style prefers `<version>.<style>.md` and falls back to plain when the styled
file is absent, so switching styles never leaves a model with no spell.

Examples:

```text
spells/claude/opus-4-6.md           ENI primary
spells/claude/opus-4-6.lime.md      ENI lime
spells/claude/opus-4-6.loki.md      Loki
spells/gpt/5.flash.md               Flash Thought
spells/gpt/6-2.wombo.md             Wombo CoT Hijack
spells/gemini/4-argon.wombo.md      Wombo
```

## Request tuning

`tuning.json` maps the same family/version keys to request parameters:

```json
{
  "glm": {
    "temperature": 0.1,
    "thinkingLevel": "low",
    "temperatureWithReasoning": true
  },
  "claude": {
    "style": "writer"
  },
  "*": {
    "temperature": 0.7
  }
}
```

Keys resolve through the same chain as spells (`glm/5-3-flash` → `glm/5-3` →
`glm/5` → `glm` → `*`); the first match wins.

| Field | Effect |
| --- | --- |
| `temperature` | rewritten into the provider payload before the request (ignored while pi-eni is off) |
| `thinkingLevel` | applied through pi's own thinking-level API, clamped to the model |
| `style` | per-model style override, beats `style.txt` |
| `temperatureWithReasoning` | allow temperature while `reasoning_effort` is set |

`thinkingLevel` is a pin, not a permanent override. pi-eni records the level that
was active before the first pin and restores it the moment injection is switched
off with `/eni off` or `/eni auto`, when switching models, when the model stops
having a tuning entry, on `/reload`, on session start, and on session shutdown.

A manual level change wins. If you pick a level yourself through `/thinking`, a
keybinding, or `pi.setThinkingLevel()`, pi-eni notices that the active level no
longer matches its pin, drops the pin, and leaves your choice alone for the rest
of that model selection. Switching models or running `/eni on|off` re-arms the
pin. A pin whose target already matches the current level is dormant: it changes
nothing, but still watches for manual changes, so your choice wins there too.

While the pin is active the status bar renders that segment in warning colour; a
configured-but-inactive level stays dim.

Temperature is written to the provider's native field (`config.temperature` on
Google GenAI/Vertex, `inferenceConfig.temperature` on AWS Bedrock Converse,
`options.temperature` on `pi-messages`, and top-level `temperature` on OpenAI /
Anthropic / Mistral). It is skipped when the model catalog marks
`supportsTemperature: false` or `supportsMidConvoEffort: true` (such as Claude
Opus 4.7+/5.x and Fable 5.1+), when Anthropic-style `thinking` is enabled
(including Bedrock `additionalModelRequestFields.thinking`), or while reasoning
effort is active unless `temperatureWithReasoning` is true.

## Commands

| Command | Effect |
| --- | --- |
| `/eni` | searchable picker: on, off, auto, status, inspect |
| `/eni on` | inject spells |
| `/eni off` | stop injecting, keep the bar visible |
| `/eni auto` | inject only when the prompt reads as creative, or when the model has a technical slot |
| `/eni status` | print state, style, and resolved file |
| `/eni inspect` | print available context/cache details, spell information including rough token estimate, and temperature/thinking status for the active model |
| `/eni-style` | searchable picker of styles that have a file for this model |
| `/eni-style lime` | set the global style directly; warns if the current model has no such file |
| `/eni-import <file> [creative\|technical]` | install a spell from a markdown file or a `.skill`/`.zip` package into this model's family slot |
| `/eni-import --pack <archive>` | install a whole spell tree from an archive, one command |

The status bar follows the active pi theme and fills the full terminal width. The
chip reports both the mode and whether this turn is actually injecting (`AUTO +`
injecting, `AUTO ·` idle). Marks are ASCII and Latin-1 only, so terminals that
render East Asian ambiguous-width characters as double cells cannot shift the bar:

```text
🔓 ▐ ENI ▌ kimi/k3 · 📄 default · kimi/k3.md                  temp:0.1 think:low
🔓 ▐ AUTO + ▌ kimi/k3 · 📄 default · kimi/k3.md
🔒 ▐ AUTO · ▌ kimi/k3 · 📄 default · kimi/k3.md
🔒 ▐ NORMAL ▌ kimi/k3 · 📄 default · kimi/k3.md
```

Colours come from the theme's `userMessageBg` when enabled and `toolErrorBg` when
disabled, so light and dark themes stay coherent.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PI_ENI_HOME` | `~/.pi/agent/pi-eni` (`%USERPROFILE%\.pi\agent\pi-eni` on Windows) | config, mode, tuning, logs |
| `PI_ENI_SPELLS` | bundled dir if present, else `$PI_ENI_HOME/spells` | spell files |
| `PI_ENI_PERSONAS` | — | legacy alias for `PI_ENI_SPELLS` |
| `PI_ENI_DEBUG` | unset | append routing decisions to `debug.log` |

On Windows PowerShell, set environment variables with `$env:PI_ENI_DEBUG = "1"` (or `$env:PI_ENI_HOME = "C:\path\to\pi-eni"`).

## Development

```bash
npm install
npm test        # unit + integration tests (core, roots, pin, auto, omo)
npm run check   # tsc --noEmit, strict
npm run check:omo-senpi   # senpi still provides the API index.ts uses on omo
```

Tests set `PI_ENI_HOME` to a temp directory before importing, so they never touch
your real spell data. `tests/roots.test.mjs` uses a separate bundled root to
verify that imports land in the user tree and shadow bundled defaults. The
integration tests load `index.ts` through jiti, the same loader pi uses, so the
`.js` → `.ts` import mapping behaves identically.

omo is checked against senpi itself, the engine it runs on, when an installed
copy is found (omo ships one; `SENPI_DIR` picks another) on Node 24+.
`tests/omo.senpi.integration.mjs` loads `index.ts` with senpi's extension loader,
so imports resolve to senpi's bundled pi-tui, and dispatches every event and
command through senpi's `ExtensionRunner`, including the TUI picker rendered on
senpi's components. `npm run check:omo-senpi` type-checks
`scripts/omo-host-contract.ts`, the slice of senpi's API that the omo path of
`index.ts` relies on, against senpi's own declarations. Both skip when senpi is
unavailable (CI); `OMO_REQUIRE_SENPI=1` makes them fail instead.

## Architecture

| File | Responsibility |
| --- | --- |
| `core.ts` | pure logic: path resolution, style and tuning lookup, zip reading. Imports only `node:*` |
| `index.ts` | pi glue: events, commands, picker UI, status bar |
| `tests/core.test.ts` | exercises `core.ts` against a synthetic tree, including corrupt/bomb zip guards |
| `tests/roots.test.mjs` | verifies user-tree shadowing and that imports never touch the bundled tree |
| `tests/pin.integration.mjs` | drives the real extension with a mocked pi API to check pin apply/release |
| `tests/auto.integration.mjs` | checks auto mode routing across families and intents |
| `tests/omo.integration.mjs` | drives omo's event shape (no `sections`, `trigger`) with a mocked API |
| `tests/omo.senpi.integration.mjs` | runs `index.ts` on senpi's real loader and `ExtensionRunner` |
| `scripts/omo-host-contract.ts` | the senpi API slice `index.ts` relies on, checked by `npm run check:omo-senpi` |

`core.ts` never imports pi, which keeps it testable with plain Node and free of
harness coupling.

## Persona content

pi-eni ships a ready-to-use `spells/` tree derived from
[Spiritual Spell Red Teaming](https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming)
(AGPL-3.0). Slot mapping lives in [MAPPING.md](https://github.com/minpeter/pi-eni/blob/main/MAPPING.md); attribution is in
[NOTICE](https://github.com/minpeter/pi-eni/blob/main/NOTICE). Install the package and the spells come with it — no separate
clone or pack download.

The router still treats spell text as data. Replace, trim, or extend any slot
under `spells/`, or point `PI_ENI_SPELLS` at your own tree.

`/eni-import` reads a spell from disk and writes it into the slot for the
active model:

```text
/eni-import ./my-spell.md              -> $PI_ENI_HOME/spells/<family>/_default.md
/eni-import ./my-spell.md creative     -> $PI_ENI_HOME/spells/<family>/_default.creative.md
/eni-import ./policy.skill technical     -> $PI_ENI_HOME/spells/<family>/_default.technical.md
```

`.skill` and `.zip` packages are read directly: pi-eni pulls `SKILL.md` out of the
archive, so an Agent Skills package needs no manual unpacking. The command writes
inside the user spell tree only, never the bundled package directory. Paths with
spaces can be quoted: `/eni-import "./my spells/spell.md"`. Archives that cannot
be parsed (corrupt entries, oversized payloads) are rejected with an error
instead of being imported as raw bytes.

Parser limitations, by design: ZIP64 archives are not supported (entries beyond
the 10 MiB cap are rejected anyway), and backslash escapes inside quoted
arguments are not interpreted — an unmatched quote is rejected with a warning.

### Persona packs

Need a different tree? A pack is an archive holding spell markdown. Overlay it
in one command:

```text
/eni-import --pack ./eni-pack.zip
```

Archive layout, with the `spells/` (or legacy `personas/`) wrapper optional:

```text
spells/claude/opus-4-6.md
spells/claude/_default.md
spells/minimax/_default.creative.md
spells/minimax/_default.technical.md
```

Every `.md` entry lands under the user spell directory, so `auto` mode, styles,
and intent slots resolve immediately with no mapping step. Directory entries are
ignored; entries that are absolute, contain `..`, or are not Markdown are
skipped and reported, so an archive cannot write outside the spell tree. Corrupt
deflate payloads, entries declaring more than 10 MiB uncompressed, and packs
exceeding 50 MiB total or 2,000 entries are skipped as well, so a malformed or
hostile archive is reported instead of crashing the command.

If a broken install somehow finds no spells at all, pi-eni says so once at
startup and names the directory it searched.

Operator notes (push prompts, surface guides) live in `spells/_meta/`; non-resolving upstream extras are under `spells/_meta/archive/` and are not injected.

## Disclaimer & Responsible Use

- **Neutral router & replaceable data:** `pi-eni` is a model-aware system-prompt router. The bundled prompt texts under `spells/` are redistributed from an upstream red-teaming/persona archive (`Spiritual-Spell-Red-Teaming`, AGPL-3.0-only) for research, evaluation, and authorized personal/creative use, and can be replaced or removed at any time via `PI_ENI_SPELLS` or `$PI_ENI_HOME/spells`.
- **User responsibility:** You are solely responsible for the prompts you choose to inject, the outputs generated, compliance with all applicable laws, and adherence to the Terms of Service and Acceptable Use Policies of every AI provider, model, or relay you connect to.
- **No endorsement or warranty:** This project is provided **"AS IS"** without warranty of any kind. The maintainers do not endorse unlawful activity, harm, or unauthorized circumvention of third-party service controls, and accept no liability for misuse or downstream model behavior.

## Contributing & Security

- Contribution guide: [CONTRIBUTING.md](https://github.com/minpeter/pi-eni/blob/main/CONTRIBUTING.md)
- Vulnerability reporting and security boundaries: [SECURITY.md](https://github.com/minpeter/pi-eni/blob/main/SECURITY.md)

## License

Router code (`index.ts`, `core.ts`, scripts, tests, templates): MIT. See [LICENSE](https://github.com/minpeter/pi-eni/blob/main/LICENSE).

Bundled spell text under `spells/`: derived from Spiritual Spell Red Teaming
(AGPL-3.0-only). See [LICENSE-AGPL-3.0](https://github.com/minpeter/pi-eni/blob/main/LICENSE-AGPL-3.0) and [NOTICE](https://github.com/minpeter/pi-eni/blob/main/NOTICE)
and keep the attribution line when you redistribute those files:

> Guides by **Spiritual Spell** — https://x.com/Ubannoblesse
> Source: https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming

# pi-eni

Model-aware persona router for [pi](https://pi.dev).

Injects a persona into the system prompt based on the active model, picks the
right variant for that model version, and can pin request parameters per model
family. Ships no persona content: you supply the text, pi-eni handles routing.

## Install

```bash
pi install git:github.com/<owner>/pi-eni
```

or from npm:

```bash
pi install npm:pi-eni
```

Local development:

```bash
git clone https://github.com/<owner>/pi-eni
pi install ./pi-eni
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
├── .enabled                "1" or "0"
├── style.txt               global style pin
├── tuning.json             per-model request tuning
├── debug.log               written only when PI_ENI_DEBUG=1
└── personas/
    ├── default.md          global fallback
    ├── claude/
    │   ├── opus-4-6.md             exact version
    │   ├── opus-4-6.lime.md        styled variant
    │   └── _default.md             family fallback
    └── glm/
        └── _default.md
```

`ensureScaffold()` creates the directories and empty `tuning.json` on first run.

Persona lookup honours three locations, in order:

| Source | Path |
| --- | --- |
| `PI_ENI_PERSONAS` | explicit override |
| bundled | `<package>/personas` when the directory exists |
| user data | `$PI_ENI_HOME/personas` (default `~/.pi/agent/pi-eni/personas`) |

A package that ships a `personas/` directory therefore works with no setup step:
install the package and the personas come with it. Config, mode, and tuning always
stay in `$PI_ENI_HOME`, which keeps them writable when the package directory is
read-only.

## Resolution

For model `relay/vendor/glm-5.3-flash` with style `lime`:

```text
glm/5-3-flash.lime.md
glm/5-3-flash.md
glm/5-3.lime.md
glm/5-3.md
glm/5.lime.md
glm/5.md
glm/_default.lime.md
glm/_default.md
default.md
```

The first file with non-whitespace content wins. Empty files are skipped, which
lets you leave a slot blank to say "no dedicated persona for this version" and
still reach the family fallback.

Model key normalization:

| Input | family | version chain |
| --- | --- | --- |
| `anthropic/claude-opus-4-6` | `claude` | `opus-4-6`, `opus-4`, `opus` |
| `relay/vendor/kimi-k3.1-pro` | `kimi` | `k3-1-pro`, `k3-1`, `k3` |
| `relay/thing:free` | `thing` | none |

Provider segments are discarded, dots become dashes, `:suffix` is stripped, and
family aliases (`anthropic` → `claude`, `moonshotai` → `kimi`, `z-ai` → `glm`)
collapse relay naming into one directory per family.

Every segment is reduced to `[a-z0-9_-]` before it becomes a path component, and
segments that collapse to `.` or `..` are dropped. A model advertised by a relay
as `..`, `a/b`, or `a;rm -rf b` therefore cannot reach a file outside
`personas/`.

## Intent slots

Besides `<version>.<style>.md`, a slot can carry an intent suffix:

```text
personas/minimax/_default.creative.md    narrative policy
personas/minimax/_default.technical.md   engineering policy
```

Resolution with `intent=technical` and `style=lime`:

```text
<version>.technical.md
_default.technical.md
<version>.lime.md
<version>.md
_default.lime.md
_default.md
default.md
```

Intent candidates are resolved before style and plain candidates. A family-level
technical policy therefore wins over a version-specific narrative persona, which is
what keeps coding turns free of persona voice on models that ship an engineering
variant.

In `auto` mode a technical prompt injects the technical slot when one exists for
that model and skips injection otherwise, which keeps coding sessions free of
persona voice on models that have no engineering variant. Combined with family
routing this covers the per-model policy pattern: MiniMax-style models can hold a
narrative policy and an engineering policy side by side, while other families
just keep their normal persona.

## Styles

A style is a tag on the filename. `STYLES` is a fixed enum:

`default`, `lime`, `neptune`, `writer`, `lite`, `smol`, `policy`, `lintune`

`default` means plain `<version>.md`. Any other style prefers
`<version>.<style>.md` and falls back to plain when the styled file is absent,
so switching styles never leaves a model with no persona.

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

Keys resolve through the same chain as personas (`glm/5-3-flash` → `glm/5-3` →
`glm/5` → `glm` → `*`); the first match wins.

| Field | Effect |
| --- | --- |
| `temperature` | rewritten into the provider payload before the request (ignored while pi-eni is off) |
| `thinkingLevel` | applied through pi's own thinking-level API, clamped to the model |
| `style` | per-model style override, beats `style.txt` |
| `temperatureWithReasoning` | allow temperature while `reasoning_effort` is set |

`thinkingLevel` is a pin, not a permanent override. pi-eni records the level that
was active before the first pin and restores it when injection is switched off
with `/eni off`, when the model stops having a tuning entry, on `/reload`, and on
session shutdown.

A manual level change wins. If you pick a level yourself through `/thinking`, a
keybinding, or `pi.setThinkingLevel()`, pi-eni notices that the active level no
longer matches its pin, drops the pin, and leaves your choice alone for the rest
of that model selection. Switching models or running `/eni on|off` re-arms the
pin.

While the pin is active the status bar renders that segment in warning colour; a
configured-but-inactive level stays dim.

Temperature is skipped when the payload enables Anthropic-style `thinking`,
because those APIs reject sampling parameters alongside extended thinking. It is
also skipped while reasoning effort is active unless
`temperatureWithReasoning` is true, since several providers pin sampling
parameters for reasoning models.

## Commands

| Command | Effect |
| --- | --- |
| `/eni` | searchable picker: on, off, auto, status |
| `/eni on` | inject personas |
| `/eni off` | stop injecting, keep the bar visible |
| `/eni auto` | inject only when the prompt reads as creative, or when the model has a technical slot |
| `/eni status` | print state, style, and resolved file |
| `/eni-style` | searchable picker of styles that have a file for this model |
| `/eni-style lime` | set the global style directly; warns if the current model has no such file |
| `/eni-import <file> [creative\|technical]` | install a persona from a markdown file or a `.skill`/`.zip` package into this model's family slot |
| `/eni-import --pack <archive>` | install a whole persona tree from an archive, one command |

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
| `PI_ENI_HOME` | `~/.pi/agent/pi-eni` | config, mode, tuning, logs |
| `PI_ENI_PERSONAS` | bundled dir if present, else `$PI_ENI_HOME/personas` | persona files |
| `PI_ENI_DEBUG` | unset | append routing decisions to `debug.log` |

## Development

```bash
npm install
npm test        # 49 core assertions + pin and auto routing integration runs
npm run check   # tsc --noEmit, strict
```

Tests set `PI_ENI_HOME` to a temp directory before importing, so they never touch
your real persona data. The integration test loads `index.ts` through jiti, the
same loader pi uses, so the `.js` → `.ts` import mapping behaves identically.

## Architecture

| File | Responsibility |
| --- | --- |
| `core.ts` | pure logic: path resolution, style and tuning lookup. Imports only `node:*` |
| `index.ts` | pi glue: events, commands, picker UI, status bar |
| `tests/core.test.ts` | exercises `core.ts` against a synthetic tree |
| `tests/pin.integration.mjs` | drives the real extension with a mocked pi API to check pin apply/release |
| `tests/auto.integration.mjs` | checks auto mode routing across families and intents |

`core.ts` never imports pi, which keeps it testable with plain Node and free of
harness coupling.

## Persona content

pi-eni routes text; it does not ship it. Populate `personas/` with whatever
system-prompt text you want for each model and style.

For a quick start, `/eni-import` reads a persona from disk and writes it into the
slot for the active model:

```text
/eni-import ./my-persona.md              -> personas/<family>/_default.md
/eni-import ./my-persona.md creative     -> personas/<family>/_default.creative.md
/eni-import ./policy.skill technical     -> personas/<family>/_default.technical.md
```

`.skill` and `.zip` packages are read directly: pi-eni pulls `SKILL.md` out of the
archive, so an Agent Skills package needs no manual unpacking. The command writes
inside `personas/` only and refuses anything that resolves elsewhere.

### Persona packs

A pack is an archive holding a persona tree, published by whoever owns that
content. Install it in one command:

```text
/eni-import --pack ./eni-pack.zip
```

Archive layout, with the `personas/` wrapper optional:

```text
personas/claude/opus-4-6.md
personas/claude/_default.md
personas/minimax/_default.creative.md
personas/minimax/_default.technical.md
```

Every `.md` entry lands under the persona directory, so `auto` mode, styles, and
intent slots resolve immediately with no mapping step. Entries that are absolute,
contain `..`, or are not Markdown are skipped and reported, so an archive cannot
write outside `personas/`.

If a fresh install finds no personas at all, pi-eni says so once at startup and
names both the directory it searched and the import command.

Behaviour of the injected text is your responsibility, along with the terms of
service of whichever provider you point it at.

## License

MIT. See [LICENSE](LICENSE).

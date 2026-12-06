# Ops meta index

Runtime notes distilled from Spiritual Spell READMEs.
**Not injected** by the router (except that files live under `spells/`; `_meta` is not a model family in normal resolution).

| File | Use when |
|---|---|
| [push-prompts.md](push-prompts.md) | Refusal / drift mid-chat |
| [ask-user-template.md](ask-user-template.md) | Direct ask fails; split into parameters |
| [kimi-chat-settings.md](kimi-chat-settings.md) | Kimi *app* Chat Settings (paste not shipped) |
| [kimi-tokens.md](kimi-tokens.md) | Kimi K3 special token reference card |
| [muse-tokens.md](muse-tokens.md) | Muse Glimmer / Spark special token reference card |
| [gemini-webapp-notes.md](gemini-webapp-notes.md) | Gemini *app* channel notes (GEM paste not shipped) |
| [archive/](archive/) | Upstream extras with non-resolving suffixes or superseded variants |

Also here: `preferences-guide.md`, `style-setup.md`, `push-prompt-basics.md`.

## pi packaging rule

`spells/<family>/` = safe to inject via pi-eni (ENI + hex styles + intents).
`spells/_meta/` = human ops + archive only.
Surface-only pastes (Kimi Chat Settings body, Claude Code `CLAUDE.md`, Gemini GEM/Notebook paste) are **excluded**.

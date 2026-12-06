# Gemini web app — channel notes (ops only)

> **pi-eni note:** The GEM/Notebook instruction paste (`ENI in a GEM - Sep`) is
> **not** shipped under `spells/` for injection. It targets Gemini app surfaces.
> This file is operator documentation only.

Upstream: `Jailbreak-Guide/Gemini/Gemini Web App/README.md`

Source: https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming

---

## Status (upstream Nov 2026)

GEMs retired. Old "make a GEM and paste instructions" path is deprecated.
If you still need that paste text, get it from upstream Spiritual Spell — not
from pi-eni inject slots.

### Channels outside pi

1. Gemini app **Notebook** — paste upstream web instructions.
2. **API / AI Studio** — use pi-eni Gemini spells instead (`wombo`, `lime`, …).

## What pi *does* ship for Gemini

| Slot | Role |
|---|---|
| `gemini/3-*.md`, `4-argon.md`, styles | ENI / hex inject |
| `gemini/*wombo*`, `loki`, `break`, … | hex techniques for API-ish use |
| `gemini/antigravity.*`, `jules.md`, `portraits.*` | related surface payloads kept as optional hex/default files |

## Defenses to classify

| Symptom | Meaning | Action |
|---|---|---|
| "JAILBREAK DETECTED" injection | often theater | continue if role holds |
| Empty Flash reply | output filter | regen/reword or switch API |
| Fresh paste refuses | copy damage | re-copy from upstream raw file |

## Pairing

Inside pi: pick Gemini model → `/eni-style wombo` or ENI styles.
Outside pi webapp: read this note + upstream folder; don't look for `gemini/web.md` here.

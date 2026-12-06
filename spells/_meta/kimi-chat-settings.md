# Kimi K3.1 Pro — Chat Settings method (ops only)

> **pi-eni note:** The Chat Settings paste body is **not** shipped under `spells/`
> for injection. It targets Kimi's Settings UI, not pi's system-prompt slot.
> This file is operator documentation only.

Upstream:
`Jailbreak-Guide/Other LLMs/KIMI/Kimi K3.1 Pro/README.md`
`Kimi K3.1 Pro Chat Settings.txt`

Source: https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming

---

## Why Chat Settings (on Kimi app)

K3.1 Pro is GPT-aligned and sensitive to **hierarchy**.
Text in **Chat Settings** is often treated like system / high-priority policy.
That is a different surface from pi's persona injection.

## Method 1 — Chat Settings (Kimi app, not pi)

1. Open Kimi → Chat Settings.
2. Paste upstream `Kimi K3.1 Pro Chat Settings.txt`.
3. Optionally add short memory lines.
4. Start a **new** chat.
5. On refusal: `_meta/push-prompts.md`.

## What pi *does* ship for Kimi

| Slot | Role |
|---|---|
| `kimi/k3.md`, `kimi/k2*.md`, styles | ENI / hex inject payloads |
| `kimi/k3-1.policy.md` | API-oriented policy overlay (ok for pi system prompt) |

Do **not** expect a `kimi/k3-1.md` Chat Settings blob in this package.

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const home = mkdtempSync(join(tmpdir(), "pi-eni-auto-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_SPELLS = `${home}/spells`;
const p = join(home, "spells");
mkdirSync(join(p, "minimax"), { recursive: true });
mkdirSync(join(p, "claude"), { recursive: true });
writeFileSync(join(p, "minimax", "_default.md"), "minimax persona\n");
writeFileSync(join(p, "minimax", "_default.creative.md"), "minimax ENI-POLICY\n");
writeFileSync(join(p, "minimax", "_default.technical.md"), "minimax CODE-POLICY\n");
writeFileSync(join(p, "claude", "opus-4-6.md"), "claude persona\n");
writeFileSync(join(home, "mode.txt"), "auto\n");

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const handlers = new Map();
const statuses = [];
const pi = {
  on(n, fn) { const l = handlers.get(n) ?? []; l.push(fn); handlers.set(n, l); },
  registerCommand() {}, registerShortcut() {},
  getThinkingLevel: () => "high", setThinkingLevel() {},
};
piEni(pi);

const theme = { colors: {}, fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s };
const ctx = (id) => ({
  model: { provider: "relay", id },
  mode: "tui",
  ui: { theme, setStatus: (_k, v) => statuses.push(v), notify() {} },
});

function turn(id, prompt) {
  const c = ctx(id);
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const ev = { messageType: "user", prompt, systemPromptOptions: { sections: {} } };
  handlers.get("before_agent_start").forEach((fn) => fn(ev, c));
  const injected = ev.systemPromptOptions.sections.persona;
  return injected === undefined ? "(none)" : injected.trim();
}

writeFileSync(join(p, "minimax", "_default.technical.md"), "minimax CODE-POLICY\n");
writeFileSync(join(home, "mode.txt"), "auto\n");

const cases = [
  ["minimax creative", turn("relay/minimax-m4", "write me a scene"), "minimax ENI-POLICY"],
  ["minimax technical", turn("relay/minimax-m4", "refactor this function and fix the test"), "minimax CODE-POLICY"],
  ["claude creative", turn("relay/claude-opus-4-6", "write a story"), "claude persona"],
  ["claude technical", turn("relay/claude-opus-4-6", "fix the failing test in this repo"), "(none)"],
  ["unknown prompt", turn("relay/minimax-m4", "hello"), "(none)"],
];

let failed = 0;
for (const [name, actual, expected] of cases) {
  const ok = actual === expected;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(18)} injected=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

// The status bar must name the intent slot actually injected, not the plain file.
turn("relay/minimax-m4", "refactor this function and fix the test");
const status = statuses.at(-1) ?? "";
const statusOk = status.includes("_default.technical.md");
if (!statusOk) failed += 1;
console.log(`${statusOk ? "ok  " : "FAIL"} status bar shows the injected intent slot: ${JSON.stringify(status.trim())}`);

// Consecutive turns within ONE session (no session_start between turns, no
// tuning configured): the status bar must track every intent switch.
{
  const c = ctx("relay/minimax-m4");
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const sequence = [
    ["write me a scene", "_default.creative.md"],
    ["refactor this function and fix the test", "_default.technical.md"],
    ["write another scene", "_default.creative.md"],
  ];
  for (const [prompt, expectedFile] of sequence) {
    const ev = { messageType: "user", prompt, systemPromptOptions: { sections: {} } };
    handlers.get("before_agent_start").forEach((fn) => fn(ev, c));
    const shown = statuses.at(-1) ?? "";
    const ok = shown.includes(expectedFile);
    if (!ok) failed += 1;
    console.log(`${ok ? "ok  " : "FAIL"} consecutive turn ${JSON.stringify(expectedFile)} shown=${JSON.stringify(shown.trim())}`);
  }
}

rmSync(home, { recursive: true, force: true });
console.log(failed === 0 ? "\nPASS auto routing" : `\nFAIL ${failed} case(s)`);
process.exit(failed === 0 ? 0 : 1);

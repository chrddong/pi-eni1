// Hosts on an older extension API (omo) send before_agent_start without
// messageType or systemPromptOptions.sections and apply a returned
// systemPrompt. This drives /eni on|off|auto against that event shape.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const home = mkdtempSync(join(tmpdir(), "pi-eni-omo-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_SPELLS = join(home, "spells");
const p = join(home, "spells");
mkdirSync(join(p, "glm"), { recursive: true });
writeFileSync(join(p, "glm", "_default.md"), "glm SPELL-TEXT\n");
writeFileSync(join(home, "mode.txt"), "off\n");

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const handlers = new Map();
const commands = new Map();
const pi = {
  on(n, fn) { const l = handlers.get(n) ?? []; l.push(fn); handlers.set(n, l); },
  registerCommand(name, def) { commands.set(name, def); },
  registerShortcut() {},
  getThinkingLevel: () => "high", setThinkingLevel() {},
};
piEni(pi);

const theme = { colors: {}, fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s };
const ctx = {
  model: { provider: "relay", id: "glm-5.3-flash" },
  mode: "tui",
  ui: { theme, setStatus() {}, notify() {} },
};
handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, ctx));

const BASE = "BASE PROMPT";
function turn(prompt, trigger = "prompt") {
  const ev = { type: "before_agent_start", prompt, trigger, systemPrompt: BASE, systemPromptOptions: { cwd: home } };
  let systemPrompt = BASE;
  for (const fn of handlers.get("before_agent_start")) {
    const result = fn(ev, ctx);
    if (result?.systemPrompt !== undefined) systemPrompt = result.systemPrompt;
  }
  return systemPrompt;
}
const eni = (arg) => commands.get("eni").handler(arg, ctx);
const injected = "BASE PROMPT\n\n<persona>\nglm SPELL-TEXT\n</persona>";

const cases = [];
const check = (name, actual, expected) => cases.push([name, actual, expected]);

check("starts off", turn("hello"), BASE);
await eni("on");
check("/eni on injects", turn("hello"), injected);
check("on stays on next turn", turn("and again"), injected);
await eni("off");
check("/eni off removes it", turn("hello"), BASE);
await eni("on");
check("/eni on again injects", turn("hello"), injected);
await eni("auto");
check("auto: creative prompt", turn("write me a short story"), injected);
check("auto: technical prompt", turn("fix the failing test in this repo"), BASE);
check("auto: non-user trigger", turn("write me a short story", "extension"), BASE);
await eni("off");
check("off after auto", turn("write me a short story"), BASE);

let failed = 0;
for (const [name, actual, expected] of cases) {
  const ok = actual === expected;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(24)} systemPrompt=${JSON.stringify(actual)}`);
}

rmSync(home, { recursive: true, force: true });
console.log(failed === 0 ? "\nPASS omo host" : `\nFAIL ${failed} case(s)`);
process.exit(failed === 0 ? 0 : 1);

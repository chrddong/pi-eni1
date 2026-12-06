// Hosts on an older extension API (omo) send before_agent_start without
// messageType or systemPromptOptions.sections and apply a returned
// systemPrompt. This drives /eni on|off|auto and previewSafe cache previews
// against that event shape.
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";

const home = mkdtempSync(join(tmpdir(), "pi-eni-omo-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_SPELLS = join(home, "spells");
process.env.PI_ENI_DEBUG = "1";
const p = join(home, "spells");
mkdirSync(join(p, "glm"), { recursive: true });
writeFileSync(join(p, "glm", "_default.md"), "glm SPELL-TEXT\n");
writeFileSync(join(home, "mode.txt"), "off\n");
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { thinkingLevel: "low" } }));

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const handlers = new Map();
const handlerOptions = new Map();
const commands = new Map();
let thinkingLevel = "high";
let thinkingSets = 0;
let statusUpdates = 0;
const pi = {
  on(n, fn, options) {
    const l = handlers.get(n) ?? [];
    l.push(fn);
    handlers.set(n, l);
    const o = handlerOptions.get(n) ?? [];
    o.push(options);
    handlerOptions.set(n, o);
  },
  registerCommand(name, def) { commands.set(name, def); },
  registerShortcut() {},
  getThinkingLevel: () => thinkingLevel,
  setThinkingLevel(level) {
    thinkingLevel = level;
    thinkingSets += 1;
  },
};
piEni(pi);

const theme = { colors: {}, fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s };
const ctx = {
  model: { provider: "relay", id: "glm-5.3-flash" },
  mode: "tui",
  ui: {
    theme,
    setStatus() { statusUpdates += 1; },
    notify() {},
  },
};
handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, ctx));

const BASE = "BASE PROMPT";
function turn(prompt, trigger = "prompt", extra = {}) {
  const ev = { type: "before_agent_start", prompt, trigger, systemPrompt: BASE, systemPromptOptions: { cwd: home }, ...extra };
  let systemPrompt = BASE;
  for (const fn of handlers.get("before_agent_start")) {
    const result = fn(ev, ctx);
    if (result?.systemPrompt !== undefined) systemPrompt = result.systemPrompt;
  }
  return systemPrompt;
}
function debugSize() {
  const log = join(home, "debug.log");
  return existsSync(log) ? readFileSync(log, "utf8").length : 0;
}
const eni = (arg) => commands.get("eni").handler(arg, ctx);
const injected = "BASE PROMPT\n\n<persona>\nglm SPELL-TEXT\n</persona>";

const cases = [];
const check = (name, actual, expected) => cases.push([name, actual, expected]);

const startOpts = handlerOptions.get("before_agent_start")?.[0];
check("registers runLast + previewSafe", startOpts?.runLast === true && startOpts?.previewSafe === true, true);

check("starts off", turn("hello"), BASE);
await eni("on");

// Preview in `on` mode composes the spell without touching status bar, thinking pin, or debug log.
{
  const statusesBefore = statusUpdates;
  const setsBefore = thinkingSets;
  const levelBefore = thinkingLevel;
  const logBefore = debugSize();
  check("preview: on composes spell", turn("", "prompt", { preview: true }), injected);
  check("preview: leaves status bar alone", statusUpdates, statusesBefore);
  check("preview: leaves thinking level alone", thinkingLevel === levelBefore && thinkingSets === setsBefore, true);
  check("preview: leaves debug.log alone", debugSize(), logBefore);
}

// Preview on a pi-shaped event (sections present) is a pure no-op and never mutates sections.
{
  const sections = { base: "keep" };
  const ev = {
    type: "before_agent_start",
    prompt: "",
    preview: true,
    systemPrompt: BASE,
    systemPromptOptions: { cwd: home, sections },
  };
  const res = handlers.get("before_agent_start")[0](ev, ctx);
  check("preview: pi sections path untouched", res === undefined && !("persona" in sections) && sections.base === "keep", true);
}

check("/eni on injects", turn("hello"), injected);
check("on stays on next turn", turn("and again"), injected);
await eni("off");
check("preview: off returns base", turn("", "prompt", { preview: true }), BASE);
check("/eni off removes it", turn("hello"), BASE);
await eni("on");
check("/eni on again injects", turn("hello"), injected);
await eni("auto");
// Idle auto preview must not classify a creative-looking prompt or arm the latch.
check("preview: idle auto stays off", turn("write me a short story", "prompt", { preview: true }), BASE);
check("auto: idle preview did not latch", turn("continue"), BASE);
check("auto: creative prompt", turn("write me a short story"), injected);
{
  const statusesBefore = statusUpdates;
  check("preview: auto reflects creative latch", turn("", "prompt", { preview: true }), injected);
  check("preview: technical text does not clear latch", turn("fix the failing test in this repo", "prompt", { preview: true }), injected);
  check("preview: auto leaves status bar alone", statusUpdates, statusesBefore);
  check("auto: creative latch survived preview", turn("continue"), injected);
}
check("auto: technical prompt", turn("fix the failing test in this repo"), BASE);
check("auto: non-user trigger", turn("write me a short story", "extension"), BASE);
await eni("off");
check("off after auto", turn("write me a short story"), BASE);

let failed = 0;
for (const [name, actual, expected] of cases) {
  const ok = actual === expected;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(42)} actual=${JSON.stringify(actual)}`);
}

rmSync(home, { recursive: true, force: true });
console.log(failed === 0 ? "\nPASS omo host" : `\nFAIL ${failed} case(s)`);
process.exit(failed === 0 ? 0 : 1);

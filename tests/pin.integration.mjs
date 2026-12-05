import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-eni-pin-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_PERSONAS = `${home}/personas`;
mkdirSync(join(home, "personas", "glm"), { recursive: true });
writeFileSync(join(home, "personas", "glm", "5-3-flash.md"), "glm persona\n");
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { temperature: 0.1, thinkingLevel: "low" } }));
writeFileSync(join(home, "style.txt"), "default\n");

import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const state = { level: "high" };
const applied = [];
const handlers = new Map();
const pi = {
  on(name, fn) { const list = handlers.get(name) ?? []; list.push(fn); handlers.set(name, list); },
  registerCommand() {},
  registerShortcut() {},
  getThinkingLevel: () => state.level,
  setThinkingLevel(level) { state.level = level; applied.push(level); },
};

piEni(pi);

const theme = {
  colors: { accent: { kind: "rgb", r: 1, g: 2, b: 3 }, error: { kind: "rgb", r: 1, g: 2, b: 3 },
            userMessageBg: { kind: "rgb", r: 1, g: 2, b: 3 }, toolErrorBg: { kind: "rgb", r: 1, g: 2, b: 3 } },
  fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s,
};

const ctx = {
  model: { provider: "relay", id: "glm-5.3-flash" },
  mode: "tui",
  ui: { theme, setStatus() {}, notify() {} },
};

const event = { systemPromptOptions: { sections: {} } };

const fire = (name, ev) => (handlers.get(name) ?? []).forEach((fn) => fn(ev, ctx));

console.log("start level:", state.level);
fire("session_start", { reason: "startup" });
fire("before_agent_start", event);
console.log("after turn:", state.level, "| persona injected:", typeof event.systemPromptOptions.sections.persona === "string");

event.systemPromptOptions.sections = {};
fire("session_shutdown", { reason: "reload" });
console.log("after reload shutdown:", state.level);
console.log("applied sequence:", JSON.stringify(applied));

const reloadOk = state.level === "high" && applied.includes("low");
console.log(reloadOk ? "PASS reload: pin applied then restored" : "FAIL reload");

state.level = "high";
applied.length = 0;
fire("session_start", { reason: "startup" });
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("manual test - pinned:", state.level);

handlers.get("thinking_level_select").forEach((fn) => fn({ level: "max" }, ctx));
state.level = "max";
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("manual test - after user picked max:", state.level);

const manualOk = state.level === "max";
console.log(manualOk ? "PASS manual: user choice stickied, pin released" : "FAIL manual");

handlers.get("model_select").forEach((fn) => fn({}, ctx));
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("after model reselect:", state.level);
const rearmOk = state.level === "low";
console.log(rearmOk ? "PASS rearm: pin reapplies after model change" : "FAIL rearm");

const ok = reloadOk && manualOk && rearmOk;
rmSync(home, { recursive: true, force: true });
process.exit(ok ? 0 : 1);

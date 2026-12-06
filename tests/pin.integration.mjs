import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-eni-pin-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_SPELLS = `${home}/spells`;
mkdirSync(join(home, "spells", "glm"), { recursive: true });
writeFileSync(join(home, "spells", "glm", "5-3-flash.md"), "glm spell\n");
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { temperature: 0.1, thinkingLevel: "low" } }));
writeFileSync(join(home, "style.txt"), "default\n");

import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const state = { level: "high" };
const applied = [];
const handlers = new Map();
const commands = new Map();
const pi = {
  on(name, fn) { const list = handlers.get(name) ?? []; list.push(fn); handlers.set(name, list); },
  registerCommand(name, def) { commands.set(name, def); },
  registerShortcut() {},
  getThinkingLevel: () => state.level,
  // Mirrors real pi: unsupported levels are clamped, and every effective
  // change emits thinking_level_select synchronously.
  setThinkingLevel(level) {
    const clamped = level === "xhigh" ? "high" : level;
    if (clamped === state.level) return;
    state.level = clamped;
    applied.push(clamped);
    (handlers.get("thinking_level_select") ?? []).forEach((fn) => fn({ level: clamped }, ctx));
  },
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

// /eni off must release the pin immediately, not on the next turn.
// The user manually picked max above, so that is the level to restore.
await commands.get("eni").handler("off", ctx);
console.log("after /eni off:", state.level);
const offOk = state.level === "max";
console.log(offOk ? "PASS off: pin released immediately" : "FAIL off: pin still held");

const ok = reloadOk && manualOk && rearmOk && offOk;

// Dormant pin: current level already equals the tuning target, so no set is
// needed, but a manual change must still suppress re-pinning.
await commands.get("eni").handler("on", ctx);
state.level = "low";
applied.length = 0;
fire("session_start", { reason: "startup" });
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const dormantNoSet = state.level === "low" && applied.length === 0;
console.log("dormant pin (no set needed):", state.level, "| sets:", applied.length);

state.level = "max";
handlers.get("thinking_level_select").forEach((fn) => fn({ level: "max" }, ctx));
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("dormant + manual max, next turn:", state.level);
const dormantOk = dormantNoSet && state.level === "max";
console.log(dormantOk ? "PASS dormant: manual choice survives the next turn" : "FAIL dormant: manual choice overwritten");

// Releasing a dormant pin must not change the level or emit extra sets.
await commands.get("eni").handler("off", ctx);
const dormantReleaseOk = state.level === "max";
console.log(dormantReleaseOk ? "PASS dormant release: level untouched" : "FAIL dormant release");

const allOk = ok && dormantOk && dormantReleaseOk;

// Clamped pin: tuning asks for xhigh but the model only supports high. The
// clamped event must not read as a manual change, and the pin keeps applying.
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { thinkingLevel: "xhigh" } }));
const core = await jiti.import("../core.ts");
core.resetTuningCache();
await commands.get("eni").handler("on", ctx);
state.level = "medium";
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("clamp first turn:", state.level);
state.level = "medium"; // external change without an event
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
console.log("clamp next turn:", state.level);
const clampOk = state.level === "high";
console.log(clampOk ? "PASS clamp: pin survives clamping and reapplies" : "FAIL clamp: pin released itself");

// /eni status must not claim a dormant pin is overriding anything.
await commands.get("eni").handler("off", ctx); // clear the clamp-era pin first
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { thinkingLevel: "low" } }));
core.resetTuningCache();
state.level = "low";
await commands.get("eni").handler("on", ctx);
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const notices = [];
ctx.ui.notify = (m) => notices.push(m);
await commands.get("eni").handler("status", ctx);
const statusText = notices.at(-1) ?? "";
const statusOk = statusText.includes("thinking low (already active)");
console.log(statusOk ? "PASS status: dormant pin shown as already active" : `FAIL status: ${statusText}`);

// /eni auto must release an active pin immediately (enters idle state).
await commands.get("eni").handler("off", ctx); // clear the dormant pin from the status test
state.level = "high";
await commands.get("eni").handler("on", ctx);
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const pinnedBeforeAuto = state.level === "low";
await commands.get("eni").handler("auto", ctx);
const autoReleaseOk = pinnedBeforeAuto && state.level === "high";
console.log(autoReleaseOk ? "PASS auto: pin released immediately on /eni auto" : `FAIL auto: pinned=${pinnedBeforeAuto}, level=${state.level}`);

// model_select must release an active pin immediately when switching to an untuned model,
// and an unrelated thinking_level_select emitted after switch must not suppress re-arming.
await commands.get("eni").handler("on", ctx);
state.level = "high";
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const pinnedBeforeSwitch = state.level === "low";
ctx.model = { provider: "relay", id: "claude-opus-4-6" };
fire("model_select", {});
const restoredOnSwitch = state.level === "high";
// Simulate host emitting thinking_level_select during switch, then switching back to glm.
fire("thinking_level_select", { level: "medium" });
state.level = "medium";
ctx.model = { provider: "relay", id: "glm-5.3-flash" };
fire("model_select", {});
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const switchOk = pinnedBeforeSwitch && restoredOnSwitch && state.level === "low";
console.log(switchOk ? "PASS model_select: pin released on switch and re-armed on return" : `FAIL model_select: before=${pinnedBeforeSwitch}, restored=${restoredOnSwitch}, return=${state.level}`);

// session_start (/new or /resume) must release an active pin and clear suppressedFor.
fire("thinking_level_select", { level: "max" }); // suppresses glm
state.level = "max";
fire("session_start", { reason: "new" });
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const sessionStartClearedSuppression = state.level === "low";
fire("session_start", { reason: "new" }); // active pin must be released back to max
const sessionStartOk = sessionStartClearedSuppression && state.level === "max";
console.log(sessionStartOk ? "PASS session_start: clears suppression and releases active pin" : `FAIL session_start: cleared=${sessionStartClearedSuppression}, restored=${state.level}`);

// Same-tick tuning.json size change must be noticed without manual resetTuningCache().
writeFileSync(join(home, "tuning.json"), JSON.stringify({ glm: { thinkingLevel: "minimal", temperature: 0.2 } }));
state.level = "high";
event.systemPromptOptions.sections = {};
fire("before_agent_start", event);
const hotReloadOk = state.level === "minimal";
console.log(hotReloadOk ? "PASS tuning cache: same-tick size change reloaded automatically" : `FAIL tuning cache: level=${state.level}`);

const finalOk = allOk && clampOk && statusOk && autoReleaseOk && switchOk && sessionStartOk && hotReloadOk;
rmSync(home, { recursive: true, force: true });
process.exit(finalOk ? 0 : 1);

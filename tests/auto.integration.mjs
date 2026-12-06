import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJiti } from "jiti";
import { visibleWidth } from "@earendil-works/pi-tui";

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
writeFileSync(join(p, "claude", "opus-4-6.writer.md"), "claude writer\n");
writeFileSync(join(p, "claude", "opus-4-6.lime.md"), "claude lime\n");
writeFileSync(join(home, "mode.txt"), "auto\n");

const jiti = createJiti(import.meta.url, { moduleCache: false });
const piEni = await jiti.import("../index.ts", { default: true });

const handlers = new Map();
const commands = new Map();
const statuses = [];
const notices = [];
const pi = {
  on(n, fn) { const l = handlers.get(n) ?? []; l.push(fn); handlers.set(n, l); },
  registerCommand(name, def) { commands.set(name, def); },
  registerShortcut() {},
  getThinkingLevel: () => "high", setThinkingLevel() {},
};
piEni(pi);

const theme = { colors: {}, fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s };
const ctx = (id, extra = {}) => ({
  model: { provider: "relay", id, ...extra },
  mode: "tui",
  ui: {
    theme,
    setStatus: (_k, v) => statuses.push(v),
    notify: (msg, level) => notices.push({ msg, level }),
  },
});

function turn(id, prompt) {
  const c = ctx(id);
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const ev = { messageType: "user", prompt, systemPromptOptions: { sections: {} } };
  handlers.get("before_agent_start").forEach((fn) => fn(ev, c));
  const injected = ev.systemPromptOptions.sections.persona;
  return injected === undefined ? "(none)" : injected.trim();
}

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

function check(name, cond, detail = "") {
  if (!cond) failed += 1;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
}

// Creative latch persists across unknown follow-ups and clears on technical prompts.
{
  const c = ctx("claude-opus-4-6");
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const runTurn = (prompt) => {
    const ev = { messageType: "user", prompt, systemPromptOptions: { sections: {} } };
    handlers.get("before_agent_start").forEach((fn) => fn(ev, c));
    return ev.systemPromptOptions.sections.persona?.trim() ?? "(none)";
  };
  check("creative latch activates", runTurn("write me a scene") === "claude persona");
  check("creative latch holds on unknown follow-up", runTurn("continue") === "claude persona");
  check("technical prompt clears creative latch", runTurn("fix the failing test") === "(none)");
  check("unknown after technical stays idle", runTurn("continue") === "(none)");
}

// Model switch from technical-capable minimax to claude must not leak plain spell on unknown follow-up.
{
  const c = ctx("minimax-m4");
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const ev1 = { messageType: "user", prompt: "refactor this function", systemPromptOptions: { sections: {} } };
  handlers.get("before_agent_start").forEach((fn) => fn(ev1, c));
  check("minimax enters technical slot", ev1.systemPromptOptions.sections.persona?.trim() === "minimax CODE-POLICY");

  c.model = { provider: "relay", id: "claude-opus-4-6" };
  handlers.get("model_select").forEach((fn) => fn({}, c));
  const ev2 = { messageType: "user", prompt: "continue", systemPromptOptions: { sections: {} } };
  handlers.get("before_agent_start").forEach((fn) => fn(ev2, c));
  check(
    "model switch to claude does not inject narrative spell",
    ev2.systemPromptOptions.sections.persona === undefined,
    `got=${JSON.stringify(ev2.systemPromptOptions.sections.persona)}`,
  );
}

// before_provider_request temperature guards: Anthropic enabled/adaptive thinking and reasoning shapes.
{
  writeFileSync(
    join(home, "tuning.json"),
    JSON.stringify({
      claude: { temperature: 0.7 },
      minimax: { temperature: 0.2, temperatureWithReasoning: true },
    }),
  );
  const runReq = (id, payload, modelExtra = {}) => {
    const c = ctx(id, modelExtra);
    const results = handlers.get("before_provider_request").map((fn) => fn({ payload }, c));
    return results.at(-1);
  };
  const cClaude = ctx("claude-opus-4-6");
  await commands.get("eni").handler("on", cClaude);
  check("injects temperature on plain payload", runReq("claude-opus-4-6", { model: "x" })?.temperature === 0.7);
  check("skips temperature on Anthropic enabled thinking", runReq("claude-opus-4-6", { thinking: { type: "enabled" } }) === undefined);
  check("skips temperature on Anthropic adaptive thinking", runReq("claude-opus-4-6", { thinking: { type: "adaptive" } }) === undefined);
  check("skips temperature on reasoning_effort", runReq("claude-opus-4-6", { reasoning_effort: "high" }) === undefined);
  check("skips temperature on reasoning.enabled", runReq("claude-opus-4-6", { reasoning: { enabled: true } }) === undefined);
  check("skips temperature on reasoning.max_tokens", runReq("claude-opus-4-6", { reasoning: { max_tokens: 1024 } }) === undefined);
  check("allows temperature when reasoning.enabled is false", runReq("claude-opus-4-6", { reasoning: { enabled: false } })?.temperature === 0.7);
  check("allows temperature with reasoning when temperatureWithReasoning is true", runReq("minimax-m4", { reasoning: { enabled: true } })?.temperature === 0.2);
  check("still skips Anthropic adaptive thinking even when temperatureWithReasoning is true", runReq("minimax-m4", { thinking: { type: "adaptive" } }) === undefined);

  // Provider-specific payload targets & catalog compat guards.
  writeFileSync(
    join(home, "tuning.json"),
    JSON.stringify({
      claude: { temperature: 0.7 },
      gemini: { temperature: 0.4 },
      "*": { temperature: 0.5 },
    }),
  );
  const geminiOut = runReq(
    "gemini-3-5-pro",
    { model: "gemini-3-5-pro", contents: [], config: { systemInstruction: "sys" } },
    { api: "google-generative-ai" },
  );
  check(
    "writes config.temperature for google-generative-ai without top-level temperature",
    geminiOut?.config?.temperature === 0.4 && geminiOut?.temperature === undefined && geminiOut?.config?.systemInstruction === "sys",
    JSON.stringify(geminiOut),
  );
  const bedrockOut = runReq(
    "kimi-k3",
    { modelId: "kimi-k3", messages: [], inferenceConfig: { maxTokens: 2048 } },
    { api: "bedrock-converse-stream" },
  );
  check(
    "writes inferenceConfig.temperature for bedrock-converse-stream",
    bedrockOut?.inferenceConfig?.temperature === 0.5 && bedrockOut?.temperature === undefined,
    JSON.stringify(bedrockOut),
  );
  check(
    "skips temperature on Bedrock Anthropic adaptive thinking",
    runReq(
      "claude-opus-4-6",
      { inferenceConfig: {}, additionalModelRequestFields: { thinking: { type: "adaptive" } } },
      { api: "bedrock-converse-stream" },
    ) === undefined,
  );
  const piMsgOut = runReq(
    "kimi-k3",
    { model: "kimi-k3", context: { messages: [] }, options: { maxTokens: 4096 } },
    { api: "pi-messages" },
  );
  check(
    "writes options.temperature for pi-messages",
    piMsgOut?.options?.temperature === 0.5 && piMsgOut?.temperature === undefined,
    JSON.stringify(piMsgOut),
  );
  check(
    "skips temperature when model.compat.supportsTemperature is false",
    runReq("claude-opus-4-8", { model: "claude-opus-4-8" }, { api: "anthropic-messages", compat: { supportsTemperature: false } }) === undefined,
  );
  check(
    "skips temperature when model.compat.supportsMidConvoEffort is true",
    runReq("claude-fable-5-2", { model: "claude-fable-5-2" }, { api: "anthropic-messages", compat: { supportsMidConvoEffort: true } }) === undefined,
  );

  // /eni inspect reports context delivery, cache behavior, token estimate, and temperature target or skip warning.
  notices.length = 0;
  const cOpus48 = ctx("claude-opus-4-8", {
    api: "anthropic-messages",
    contextWindow: 200000,
    compat: { supportsTemperature: false, supportsMidConvoSystemMessages: true },
  });
  handlers.get("before_agent_start").forEach((fn) =>
    fn({ messageType: "user", prompt: "hi", systemPromptOptions: { sections: {} } }, cOpus48),
  );
  await commands.get("eni").handler("inspect", cOpus48);
  const inspectOpus = notices.at(-1);
  check(
    "/eni inspect warns on skipped temperature and shows mid-convo cache mode",
    inspectOpus?.level === "warning" &&
      inspectOpus.msg.includes("sections.persona (mid-convo patch; prefix cache kept)") &&
      inspectOpus.msg.includes("skipped: model does not support temperature"),
    JSON.stringify(inspectOpus),
  );

  notices.length = 0;
  const cGemini = ctx("gemini-3-5-pro", { api: "google-generative-ai", contextWindow: 1000000 });
  await commands.get("eni").handler("inspect", cGemini);
  const inspectGemini = notices.at(-1);
  check(
    "/eni inspect reports config.temperature target and prefix collapse for Gemini",
    inspectGemini?.msg.includes("temperature 0.4 -> config.temperature") &&
      inspectGemini?.msg.includes("prefix collapse"),
    JSON.stringify(inspectGemini),
  );

  // /eni inspect reports payload-dependent target when model.api is omitted, and warns when thinking pin blocks temperature.
  notices.length = 0;
  await commands.get("eni").handler("inspect", ctx("kimi-k3"));
  const inspectUnknownApi = notices.at(-1);
  check(
    "/eni inspect reports payload-dependent target when model.api is absent",
    inspectUnknownApi?.msg.includes("payload-dependent (detected at request time)"),
    JSON.stringify(inspectUnknownApi),
  );

  writeFileSync(join(home, "tuning.json"), JSON.stringify({ claude: { temperature: 0.7, thinkingLevel: "high" } }));
  const cOpus46 = ctx("claude-opus-4-6", { api: "anthropic-messages" });
  handlers.get("before_agent_start").forEach((fn) =>
    fn({ messageType: "user", prompt: "hi", systemPromptOptions: { sections: {} } }, cOpus46),
  );
  notices.length = 0;
  await commands.get("eni").handler("inspect", cOpus46);
  const inspectPinned = notices.at(-1);
  check(
    "/eni inspect warns when an active thinking pin blocks temperature",
    inspectPinned?.level === "warning" && inspectPinned.msg.includes("skipped while thinking:high is active"),
    JSON.stringify(inspectPinned),
  );

  await commands.get("eni").handler("off", cOpus46);
  notices.length = 0;
  await commands.get("eni").handler("inspect", cOpus46);
  const inspectOff = notices.at(-1);
  check(
    "/eni inspect reports temperature as inactive when pi-eni is off",
    inspectOff?.level === "info" && inspectOff.msg.includes("inactive: not injecting"),
    JSON.stringify(inspectOff),
  );
  await commands.get("eni").handler("on", cOpus46);
}

// /eni-style reports tuning override honestly instead of claiming the global style took effect.
{
  writeFileSync(join(home, "tuning.json"), JSON.stringify({ claude: { style: "writer" } }));
  const c = ctx("claude-opus-4-6");
  notices.length = 0;
  await commands.get("eni-style").handler("lime", c);
  const last = notices.at(-1);
  check(
    "/eni-style warns when tuning overrides style",
    last?.level === "warning" && last.msg.includes("tuning:claude") && last.msg.includes("claude/opus-4-6.writer.md"),
    JSON.stringify(last),
  );
  writeFileSync(join(home, "tuning.json"), "{}\n");
}

// /eni-import reports UTF-8 byte length and explicit --pack archive errors.
{
  const utf8File = join(home, "korean.md");
  const body = "한글 스펠"; // 5 UTF-16 chars, 13 UTF-8 bytes
  writeFileSync(utf8File, `${body}\n`, "utf8");
  const c = ctx("claude-opus-4-6");
  notices.length = 0;
  await commands.get("eni-import").handler(utf8File, c);
  const importNotice = notices.at(-1);
  check(
    "/eni-import reports UTF-8 bytes",
    importNotice?.level === "info" &&
      importNotice.msg.includes(`${Buffer.byteLength(body, "utf8")} bytes`) &&
      importNotice.msg.includes("claude/_default.md"),
    JSON.stringify(importNotice),
  );

  notices.length = 0;
  await commands.get("eni-import").handler("--pack " + join(home, "does-not-exist.zip"), c);
  const packNotice = notices.at(-1);
  check(
    "/eni-import --pack reports unreadable archive error",
    packNotice?.level === "error" && packNotice.msg.includes("could not read archive"),
    JSON.stringify(packNotice),
  );
}

// Status bar width for a model with no spell ("no spell") matches terminal width without overflow.
{
  const prevCols = process.env.COLUMNS;
  process.env.COLUMNS = "80";
  const expectedWidth =
    typeof process.stdout.columns === "number" && process.stdout.columns > 0 ? process.stdout.columns : 80;
  const c = ctx("unknown-model-9");
  statuses.length = 0;
  handlers.get("session_start").forEach((fn) => fn({ reason: "startup" }, c));
  const bar = statuses.at(-1) ?? "";
  const w = visibleWidth(bar);
  check(
    "no-spell status bar fits exact terminal width",
    bar.includes("no spell") && w === expectedWidth,
    `width=${w}, expected=${expectedWidth}`,
  );
  if (prevCols === undefined) delete process.env.COLUMNS;
  else process.env.COLUMNS = prevCols;
}

rmSync(home, { recursive: true, force: true });
console.log(failed === 0 ? "\nPASS auto routing" : `\nFAIL ${failed} case(s)`);
process.exit(failed === 0 ? 0 : 1);

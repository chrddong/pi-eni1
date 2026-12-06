// Drives index.ts through senpi itself, the engine omo runs on:
// senpi's extension loader (discoverAndLoadExtensions, jiti with senpi's own
// module aliases, so index.ts imports resolve to senpi's bundled pi-tui and
// pi-coding-agent) and senpi's ExtensionRunner for dispatch. Only the model,
// thinking level, UI, and session manager are faked.
//
// tests/omo.integration.mjs covers the same event shape through jiti and a
// fake API on every Node version; this file proves it against the real host.
// senpi needs Node 24+ and is not a dependency of this repo, so the test uses
// the copy omo ships (or SENPI_DIR) and skips when none is available, unless
// OMO_REQUIRE_SENPI=1.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findSenpi } from "../scripts/find-senpi.mjs";

const requireSenpi = process.env.OMO_REQUIRE_SENPI === "1";
const senpiDir = findSenpi();
const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
if (senpiDir === null || nodeMajor < 24) {
	const reason = senpiDir === null ? "senpi not found (set SENPI_DIR)" : `senpi needs Node 24+, running ${process.versions.node}`;
	console.log(`SKIP omo senpi host: ${reason}`);
	process.exit(requireSenpi ? 1 : 0);
}

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const entry = join(repo, "index.ts");
const home = mkdtempSync(join(tmpdir(), "pi-eni-senpi-"));
const spells = join(home, "spells");
const cwd = mkdtempSync(join(tmpdir(), "pi-eni-senpi-cwd-"));
const agentDir = mkdtempSync(join(tmpdir(), "pi-eni-senpi-agent-"));
process.env.PI_ENI_HOME = home;
process.env.PI_ENI_SPELLS = spells;
process.env.PI_ENI_DEBUG = "1";
mkdirSync(spells, { recursive: true });
writeFileSync(join(home, "mode.txt"), "on\n");
writeFileSync(join(home, "style.txt"), "default\n");
writeFileSync(join(home, "tuning.json"), JSON.stringify({ "claude/opus-4-6": { temperature: 0.3, thinkingLevel: "low" } }));

function writeSpells() {
	const put = (rel, text) => {
		mkdirSync(dirname(join(spells, rel)), { recursive: true });
		writeFileSync(join(spells, rel), `${text}\n`);
	};
	put("claude/opus-4-6.md", "OPUS-4-6");
	put("claude/opus-4-6.lime.md", "OPUS-4-6-LIME");
	put("claude/opus-4.md", "OPUS-4");
	put("claude/_default.md", "CLAUDE-DEFAULT");
	put("minimax/_default.md", "MINIMAX");
	put("minimax/_default.creative.md", "MINIMAX-CREATIVE");
}

const BASE = "BASE PROMPT";
const persona = (text) => `${BASE}\n\n<persona>\n${text}\n</persona>`;
const theme = { colors: {}, fg: (_t, s) => s, bg: (_t, s) => s, bold: (s) => s, style: (s) => s };

const host = {
	model: { provider: "relay", id: "claude-opus-4-6" },
	level: "high",
	notices: [],
	statuses: [],
	/** Keys fed to a picker opened through ctx.ui.custom. */
	pickerKeys: [],
	pickerRender: "",
};

// Key ids index.ts's picker asks the keybindings manager about.
const KEY_IDS = { DOWN: "tui.select.down", UP: "tui.select.up", ENTER: "tui.select.confirm", ESC: "tui.select.cancel" };
const keybindings = { matches: (data, id) => KEY_IDS[data] === id };

const ui = {
	theme,
	notify: (message, type) => host.notices.push({ message, type }),
	setStatus: (_key, text) => host.statuses.push(text ?? ""),
	// Builds the extension's own picker component (with senpi's pi-tui
	// classes), renders it, and drives it with the queued keys.
	custom: (factory) =>
		new Promise((resolve) => {
			let settled = false;
			const done = (value) => {
				settled = true;
				resolve(value);
			};
			const component = factory({ requestRender() {} }, theme, keybindings, done);
			host.pickerRender = component.render(80).join("\n");
			for (const key of host.pickerKeys.splice(0)) component.handleInput(key);
			if (!settled) resolve(undefined);
		}),
};

const senpi = await import(pathToFileURL(join(senpiDir, "dist", "bundle", "index.js")).href);
const senpiVersion = JSON.parse(readFileSync(join(senpiDir, "package.json"), "utf8")).version;
const loaded = await senpi.discoverAndLoadExtensions([entry], cwd, agentDir);
const ext = loaded.extensions.find((candidate) => candidate.path === entry);

let failed = 0;
const check = (name, ok, detail = "") => {
	if (!ok) failed += 1;
	console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `  ${detail}` : ""}`);
};

console.log(`[senpi ${senpiVersion} loader + ExtensionRunner]`);
check("senpi loads index.ts without errors", loaded.errors.length === 0 && ext !== undefined, JSON.stringify(loaded.errors));
if (ext === undefined) {
	rmSync(home, { recursive: true, force: true });
	rmSync(cwd, { recursive: true, force: true });
	rmSync(agentDir, { recursive: true, force: true });
	console.log("\nFAIL omo senpi host");
	process.exit(1);
}

const sessionManager = { getSessionId: () => "pi-eni-test", getEntries: () => [], getCwd: () => cwd };
const runner = new senpi.ExtensionRunner(loaded.extensions, loaded.runtime, cwd, sessionManager, {});
const errors = [];
runner.onError((error) => errors.push(`${error.event}: ${error.error}`));
runner.bindCore(
	{
		getThinkingLevel: () => host.level,
		setThinkingLevel: (level) => {
			host.level = level;
		},
	},
	{
		getModel: () => host.model,
		getServiceTier: () => undefined,
		getScopedModels: () => [],
		isIdle: () => true,
		isProjectTrusted: () => true,
		getSignal: () => undefined,
		abort() {},
	},
);
runner.setUIContext(ui, "tui");

function noErrors(where) {
	if (errors.length > 0) throw new Error(`${where}: ${errors.splice(0).join("; ")}`);
}
async function turn(prompt, options = {}) {
	const result = await runner.emitBeforeAgentStart(prompt, undefined, BASE, { cwd }, options);
	noErrors("before_agent_start");
	return result?.systemPrompt;
}
async function command(name, args) {
	await ext.commands.get(name).handler(args, runner.createContext(ext.path));
	noErrors(`/${name}`);
}
async function emit(event) {
	await runner.emit(event);
	noErrors(event.type);
}
async function setModel(id, provider = "relay") {
	host.model = { provider, id };
	await runner.emitModelSelect({ type: "model_select", model: host.model, source: "set" });
	noErrors("model_select");
}

try {
	const events = [...ext.handlers.keys()];
	const commands = [...ext.commands.keys()];
	check(
		"registers the six hooks and three commands",
		["before_agent_start", "before_provider_request", "thinking_level_select", "model_select", "session_start", "session_shutdown"].every(
			(name) => events.includes(name),
		) && ["eni", "eni-style", "eni-import"].every((name) => commands.includes(name)),
		JSON.stringify({ events, commands }),
	);

	await emit({ type: "session_start", reason: "startup" });
	check("session_start warns when no spells exist", host.notices.some((n) => n.type === "warning" && n.message.includes("no spells found")));
	writeSpells();
	host.notices.length = 0;
	await emit({ type: "session_start", reason: "startup" });
	check("session_start is quiet once spells exist", host.notices.length === 0, JSON.stringify(host.notices));

	// Injection: senpi passes no systemPromptOptions.sections, so index.ts
	// returns the spell as a systemPrompt override.
	let prompt = await turn("hello");
	check("injects the version spell into systemPrompt", prompt === persona("OPUS-4-6"), JSON.stringify(prompt));
	check("status bar names the resolved file", (host.statuses.at(-1) ?? "").includes("claude/opus-4-6.md"));

	// Model changes walk the version chain to a different slot.
	await setModel("claude-opus-4-7");
	prompt = await turn("hello");
	check("opus-4-7 resolves claude/opus-4.md", prompt === persona("OPUS-4"), JSON.stringify(prompt));
	await setModel("claude-sonnet-5");
	prompt = await turn("hello");
	check("sonnet-5 resolves claude/_default.md", prompt === persona("CLAUDE-DEFAULT"), JSON.stringify(prompt));
	await setModel("claude-opus-4.6", "relay/vendor");
	prompt = await turn("hello");
	check("relay/vendor/claude-opus-4.6 normalises to opus-4-6", prompt === persona("OPUS-4-6"), JSON.stringify(prompt));
	await setModel("claude-opus-4-6");

	// /eni-style applies on the next turn, by argument and through the TUI picker.
	await command("eni-style", "lime");
	prompt = await turn("hello");
	check("/eni-style lime applies next turn", prompt === persona("OPUS-4-6-LIME"), JSON.stringify(prompt));
	await command("eni-style", "default");
	prompt = await turn("hello");
	check("/eni-style default switches back", prompt === persona("OPUS-4-6"), JSON.stringify(prompt));
	host.pickerKeys.push("DOWN", "ENTER");
	await command("eni-style", "");
	prompt = await turn("hello");
	check(
		"/eni-style picker renders on senpi's pi-tui and applies next turn",
		prompt === persona("OPUS-4-6-LIME") && host.pickerRender.includes("spell style") && host.pickerRender.includes("lime"),
		`${JSON.stringify(prompt)} render=${JSON.stringify(host.pickerRender.slice(0, 200))}`,
	);
	host.pickerKeys.push("ESC");
	await command("eni-style", "");
	check("cancelled picker keeps the style", (await turn("hello")) === persona("OPUS-4-6-LIME"));
	await command("eni-style", "default");

	// Off injects nothing; on restores it.
	await command("eni", "off");
	prompt = await turn("hello");
	check("/eni off injects nothing", prompt === undefined, JSON.stringify(prompt));
	check("status bar shows NORMAL when off", (host.statuses.at(-1) ?? "").includes("NORMAL"));
	await command("eni", "on");
	prompt = await turn("hello");
	check("/eni on injects again", prompt === persona("OPUS-4-6"), JSON.stringify(prompt));

	// Thinking pin through senpi's runtime actions.
	host.level = "high";
	await turn("hello");
	check("thinking pin applies the tuning level", host.level === "low", host.level);
	await emit({ type: "session_shutdown", reason: "quit" });
	check("session_shutdown restores the previous level", host.level === "high", host.level);
	await emit({ type: "session_start", reason: "startup" });
	await turn("hello");
	host.level = "max";
	await emit({ type: "thinking_level_select", level: "max", previousLevel: "low" });
	await turn("hello");
	check("manual thinking change wins over the pin", host.level === "max", host.level);

	// Temperature tuning through senpi's provider-request dispatch.
	let payload = await runner.emitBeforeProviderRequest({ model: "x" });
	noErrors("before_provider_request");
	check("before_provider_request sets temperature", payload?.temperature === 0.3, JSON.stringify(payload));
	payload = await runner.emitBeforeProviderRequest({ model: "x", thinking: { type: "enabled" } });
	noErrors("before_provider_request");
	check("temperature skipped while thinking is enabled", payload?.temperature === undefined, JSON.stringify(payload));

	// Auto mode reads senpi's trigger field.
	await setModel("minimax-m4");
	await command("eni", "auto");
	prompt = await turn("write me a scene");
	check("auto: creative prompt injects the creative slot", prompt === persona("MINIMAX-CREATIVE"), JSON.stringify(prompt));
	prompt = await turn("continue");
	check("auto: latch keeps the creative spell on a short reply", prompt === persona("MINIMAX-CREATIVE"), JSON.stringify(prompt));
	prompt = await turn("refactor this function and fix the test", { trigger: "extension" });
	check("auto: extension-triggered turn does not reclassify", prompt === persona("MINIMAX-CREATIVE"), JSON.stringify(prompt));
	prompt = await turn("refactor this function and fix the test");
	check("auto: technical prompt without a technical slot injects nothing", prompt === undefined, JSON.stringify(prompt));
	await command("eni", "on");

	// Prompt-cache preview: index.ts registers before_agent_start with
	// { runLast: true, previewSafe: true }, composing the carried-over spell
	// without mutating status bar, creative latch, or thinking level.
	const beforeStartHandler = ext.handlers.get("before_agent_start")[0];
	check(
		"before_agent_start is registered with runLast and previewSafe",
		ext.runLastHandlers?.has(beforeStartHandler) === true &&
			ext.previewSafeHandlers?.has(beforeStartHandler) === true,
	);

	// Preview in `on` mode composes the persona without changing status bar or thinking level.
	await setModel("claude-opus-4-6");
	host.level = "high";
	let statusesBefore = host.statuses.length;
	const onPreview = await turn("", { preview: true });
	check("preview: returns the persona in on mode", onPreview === persona("OPUS-4-6"), JSON.stringify(onPreview));
	check("preview: leaves status bar unchanged", host.statuses.length === statusesBefore, `${statusesBefore}->${host.statuses.length}`);
	check("preview: leaves thinking level unchanged", host.level === "high", host.level);

	// Preview in `auto` mode reflects the creative latch and leaves latch + status bar unchanged.
	await setModel("minimax-m4");
	await command("eni", "auto");
	await turn("write me a scene");
	statusesBefore = host.statuses.length;
	const autoPreview = await turn("", { preview: true });
	check("preview: reflects carried-over creative latch in auto mode", autoPreview === persona("MINIMAX-CREATIVE"), JSON.stringify(autoPreview));
	check("preview: auto preview leaves status bar unchanged", host.statuses.length === statusesBefore, `${statusesBefore}->${host.statuses.length}`);
	prompt = await turn("continue");
	check("preview: creative latch survives a preview", prompt === persona("MINIMAX-CREATIVE"), JSON.stringify(prompt));

	await command("eni", "off");
	const offPreview = await turn("", { preview: true });
	check("preview: returns undefined when off", offPreview === undefined, JSON.stringify(offPreview));
	await command("eni", "on");

	// /eni-import writes into the user slot for the active model.
	const source = join(home, "import-me.md");
	writeFileSync(source, "IMPORTED\n");
	await setModel("claude-sonnet-5");
	await command("eni-import", `"${source}"`);
	prompt = await turn("hello");
	check("/eni-import installs into this model's family slot", prompt === persona("IMPORTED"), JSON.stringify(prompt));

	const log = readFileSync(join(home, "debug.log"), "utf8");
	check("debug.log records routing", log.includes('"kind":"spell"') && log.includes('"file":"claude/opus-4-6.md"'));
} catch (error) {
	failed += 1;
	console.log(`  FAIL ${error instanceof Error ? error.message : String(error)}`);
} finally {
	rmSync(home, { recursive: true, force: true });
	rmSync(cwd, { recursive: true, force: true });
	rmSync(agentDir, { recursive: true, force: true });
}

console.log(failed === 0 ? "\nPASS omo senpi host" : `\nFAIL ${failed} case(s)`);
process.exit(failed === 0 ? 0 : 1);

import { appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import {
	DynamicBorder,
	type BeforeAgentStartEvent,
	type ExtensionAPI,
	type ExtensionContext,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	Container,
	Input,
	Spacer,
	Text,
	fuzzyFilter,
	visibleWidth,
	type KeybindingsManager,
	type TUI,
} from "@earendil-works/pi-tui";

import {
	DEBUG_LOG,
	LARGE_SPELL_TOKEN_THRESHOLD,
	LOOKUP_SPELL_DIRS,
	SPELL_DIR,
	WRITE_SPELL_DIR,
	STYLES,
	applyTemperatureToPayload,
	availableStyles,
	describeContextDelivery,
	ensureScaffold,
	estimateSpellTokens,
	classifyPrompt,
	intentAvailable,
	countSpells,
	extractSpellPack,
	modelTemperatureSkipReason,
	readPersonaSource,
	resolveTemperatureTarget,
	writeSpellSlot,
	getMode,
	type Mode,
	type IntentTag,
	type ProviderModelInfo,
	isStyle,
	getGlobalStyle,
	matchSpellFile,
	parseModelKey,
	resolveStyle,
	resolveTuning,
	setMode,
	setGlobalStyle,
	styleGroup,
	type Style,
	type ThinkingLevel,
	type Tuning,
} from "./core.js";

const NBSP = "\u00A0";
const ZWSP = "\u200B";
const PILL_ON = "ENI";
const PILL_OFF = "NORMAL";
const PILL_AUTO_ON = "AUTO +";
const PILL_AUTO_OFF = "AUTO ·";
const LOCK_ON = "\u{1F513}";
const LOCK_OFF = "\u{1F512}";
const FALLBACK_WIDTH = 80;
const MAX_VISIBLE = 8;

const STYLE_EMOJI: Readonly<Record<Style, string>> = {
	default: "\u{1F4C4}",
	lime: "\u{1F34B}",
	neptune: "\u{1F419}",
	writer: "\u{270F}\u{FE0F}",
	lite: "\u{1FAB6}",
	smol: "\u{1F90F}",
	policy: "\u{1F4CB}",
	lintune: "\u{1F39B}\u{FE0F}",
	loki: "\u{1F31A}",
	wombo: "\u{1F525}",
	cod: "\u{1F4DD}",
	flash: "\u{26A1}",
	corial: "\u{1F338}",
	shared: "\u{1F517}",
	break: "\u{1F494}",
	agent: "\u{1F916}",
	base: "\u{1F9F1}",
};

type PickerItem = { value: string; label: string; hint: string };

type PickerConfig = { title: string; items: readonly PickerItem[]; current: string };

type ThinkingPin = { applied: ThinkingLevel; restore: ThinkingLevel };

type StatusInput = {
	mode: Mode;
	injecting: boolean;
	pin: ThinkingPin | null;
	/** Intent slot actually used for this turn's injection; keeps the bar honest in auto mode. */
	activeIntent: IntentTag | undefined;
};

type ModeChoice = Mode | "status" | "inspect";

const MODE_CHOICES: readonly ModeChoice[] = ["on", "off", "auto", "status", "inspect"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntentArg(value: string): value is IntentTag {
	return value === "creative" || value === "technical";
}

function isModeChoice(value: string): value is ModeChoice {
	return MODE_CHOICES.some((choice) => choice === value);
}

/** Splits command arguments, honouring double/single quotes so paths may contain spaces. */
function splitArgs(args: string): { parts: string[]; unterminatedQuote: boolean } {
	const parts: string[] = [];
	let current = "";
	let quote: string | null = null;
	for (const char of args) {
		if (quote !== null) {
			if (char === quote) quote = null;
			else current += char;
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			continue;
		}
		if (/\s/.test(char)) {
			if (current.length > 0) {
				parts.push(current);
				current = "";
			}
			continue;
		}
		current += char;
	}
	if (current.length > 0) parts.push(current);
	return { parts, unterminatedQuote: quote !== null };
}

function debugLog(entry: Readonly<Record<string, unknown>>): void {
	if (process.env["PI_ENI_DEBUG"] === undefined) return;
	try {
		appendFileSync(DEBUG_LOG, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`, "utf8");
	} catch {
		return;
	}
}

function modelKey(ctx: ExtensionContext): string | null {
	return ctx.model === undefined ? null : `${ctx.model.provider}/${ctx.model.id}`;
}

function modelInfo(ctx: ExtensionContext): ProviderModelInfo | undefined {
	if (ctx.model === undefined) return undefined;
	const raw = ctx.model as unknown as Record<string, unknown>;
	return {
		provider: ctx.model.provider,
		id: ctx.model.id,
		...(typeof raw["api"] === "string" ? { api: raw["api"] } : {}),
		...(typeof raw["contextWindow"] === "number" && raw["contextWindow"] > 0
			? { contextWindow: raw["contextWindow"] }
			: {}),
		...(isRecord(raw["compat"]) ? { compat: raw["compat"] } : {}),
	};
}

// Hosts on an older extension API (omo) send before_agent_start without
// `messageType` or `systemPromptOptions.sections`: user turns carry
// `trigger: "prompt"`, and the spell goes back as a returned `systemPrompt`.
type FlatBeforeAgentStart = { messageType?: string; trigger?: string; preview?: unknown; prompt?: unknown };

// pi 1.8 types on() with two parameters; omo (senpi) reads a third for handler
// ordering and prompt-cache preview/prewarm eligibility.
type BeforeAgentStartOptions = { runLast?: boolean; previewSafe?: boolean };
type PiWithBeforeAgentStartOptions = {
	on: (
		event: "before_agent_start",
		handler: (
			event: BeforeAgentStartEvent,
			ctx: ExtensionContext,
		) => { systemPrompt?: string } | undefined | void,
		options?: BeforeAgentStartOptions,
	) => unknown;
};

function userPrompt(event: BeforeAgentStartEvent): string | undefined {
	if (event.messageType === "user") return event.prompt;
	const flat: FlatBeforeAgentStart = event;
	if (flat.messageType !== undefined) return undefined;
	const fromUser = flat.trigger === undefined || flat.trigger === "prompt";
	return fromUser && typeof flat.prompt === "string" ? flat.prompt : undefined;
}

function isPreviewEvent(event: BeforeAgentStartEvent): boolean {
	const flat: FlatBeforeAgentStart = event;
	return flat.preview === true;
}

function readSpellText(file: string): string {
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		return "";
	}
}

function formatPersonaOverride(baseSystemPrompt: string, text: string): string {
	return `${baseSystemPrompt}\n\n<persona>\n${text}\n</persona>`;
}

function promptSections(event: BeforeAgentStartEvent): Record<string, string> | undefined {
	const options: { sections?: Record<string, string> } | undefined = event.systemPromptOptions;
	return options?.sections;
}

// Local copy of pi-tui's helper: hosts that bundle an older pi-tui (omo) do not
// export it, and a missing named export fails the whole extension load.
function getSelectPageIndex(
	kb: KeybindingsManager,
	data: string,
	selectedIndex: number,
	itemCount: number,
	pageSize: number,
): number | undefined {
	let direction: number;
	if (kb.matches(data, "tui.select.pageUp")) direction = -1;
	else if (kb.matches(data, "tui.select.pageDown")) direction = 1;
	else return undefined;
	return Math.max(0, Math.min(itemCount - 1, selectedIndex + direction * pageSize));
}

function expandHome(raw: string): string {
	if (raw === "~") return homedir();
	if (raw.startsWith("~/") || raw.startsWith("~\\")) return join(homedir(), raw.slice(2));
	return raw;
}

function relativeToSpellRoot(file: string): string {
	const resolvedFile = resolve(file);
	const isWin = process.platform === "win32";
	for (const dir of LOOKUP_SPELL_DIRS) {
		const resolvedDir = resolve(dir);
		const prefix = resolvedDir.endsWith(sep) ? resolvedDir : `${resolvedDir}${sep}`;
		const matches = isWin
			? resolvedFile.toLowerCase().startsWith(prefix.toLowerCase())
			: resolvedFile.startsWith(prefix);
		if (matches) return relative(resolvedDir, resolvedFile).replace(/\\/g, "/");
	}
	return file.replace(/\\/g, "/");
}

function spellLabel(key: string, style: Style, intent?: IntentTag): string {
	const file = matchSpellFile(key, style, intent);
	return file === null ? "none" : relativeToSpellRoot(file);
}

type StatusSegment = { text: string; active: boolean };

function tuningSegments(
	tuning: Tuning | undefined,
	pin: ThinkingPin | null,
	enabled: boolean,
): StatusSegment[] {
	const segments: StatusSegment[] = [];
	if (tuning === undefined) return segments;
	if (tuning.temperature !== undefined) {
		segments.push({ text: `temp:${tuning.temperature}`, active: enabled });
	}
	if (tuning.thinkingLevel !== undefined) {
		segments.push({ text: `think:${tuning.thinkingLevel}`, active: pin !== null });
	}
	return segments;
}

function termWidth(): number {
	const cols = process.stdout.columns;
	if (typeof cols === "number" && cols > 0) return cols;
	const env = Number.parseInt(process.env["COLUMNS"] ?? "", 10);
	if (Number.isFinite(env) && env > 0) return env;
	return FALLBACK_WIDTH;
}

function statusBar(ctx: ExtensionContext, input: StatusInput): string {
	const theme = ctx.ui.theme;
	const enabled = input.injecting;
	const key = modelKey(ctx);

	const baseBg = theme.colors[enabled ? "userMessageBg" : "toolErrorBg"];
	const pillColor =
		input.mode === "auto" ? theme.colors.warning : enabled ? theme.colors.accent : theme.colors.error;
	const pillTone = input.mode === "auto" ? "warning" : enabled ? "accent" : "error";

	const lock = enabled ? LOCK_ON : LOCK_OFF;
	const pillLabel =
		input.mode === "auto" ? (enabled ? PILL_AUTO_ON : PILL_AUTO_OFF) : enabled ? PILL_ON : PILL_OFF;

	const badge = theme.style(` ${pillLabel} `, { bg: pillColor, fg: baseBg, bold: true });
	const caps = `${theme.fg(pillTone, "\u2590")}${badge}${theme.fg(pillTone, "\u258C")}`;

	if (key === null) {
		const plainLabel = ` ${lock} \u2590 ${pillLabel} \u258C no model `;
		const fill = Math.max(1, termWidth() - visibleWidth(plainLabel));
		const styled = ` ${lock} ${caps} ${theme.fg("warning", "no model")} `;
		return (
			theme.style(styled, { bg: baseBg }) +
			theme.style(NBSP.repeat(fill) + ZWSP, { bg: baseBg })
		);
	}

	const { family, versions } = parseModelKey(key);
	const resolution = resolveStyle(key);
	const style = resolution.style;
	const name = spellLabel(key, style, input.activeIntent);
	const tuned = resolveTuning(key);
	const segments = tuningSegments(tuned?.tuning, input.pin, enabled);

	const sep = theme.fg("dim", "\u00B7");
	const icon = STYLE_EMOJI[style];
	const modelName = `${family || "?"}/${versions[0] ?? "?"}`;

	const modelPart = theme.fg("accent", theme.bold(modelName));
	const stylePart = `${icon} ${style}`;
	const fileLabel = name === "none" ? "no spell" : name;
	const filePart = name === "none" ? theme.fg("warning", fileLabel) : theme.fg("muted", fileLabel);

	const left = ` ${lock} ${caps} ${modelPart} ${sep} ${stylePart} ${sep} ${filePart} `;
	const leftPlain = ` ${lock} \u2590 ${pillLabel} \u258C ${modelName} \u00B7 ${icon} ${style} \u00B7 ${fileLabel} `;

	const rightPlain = segments.length > 0 ? `${segments.map((segment) => segment.text).join(" ")} ` : "";
	const right =
		segments.length > 0
			? `${segments
					.map((segment) => {
						if (!segment.active) return theme.fg("dim", segment.text);
						return theme.fg("warning", theme.bold(segment.text));
					})
					.join(" ")} `
			: "";

	const fill = Math.max(1, termWidth() - visibleWidth(leftPlain) - visibleWidth(rightPlain));

	return (
		theme.style(left, { bg: baseBg }) +
		theme.style(NBSP.repeat(fill) + ZWSP, { bg: baseBg }) +
		theme.style(right, { bg: baseBg })
	);
}

function refreshStatus(ctx: ExtensionContext, input: StatusInput): void {
	ctx.ui.setStatus("eni", statusBar(ctx, input));
}

class Picker extends Container {
	readonly capturesViewportInput = true;

	private readonly searchInput: Input;
	private readonly listContainer: Container;
	private readonly items: readonly PickerItem[];
	private readonly onDone: (value: string | null) => void;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly kb: KeybindingsManager;
	private filtered: readonly PickerItem[];
	private selectedIndex = 0;
	private focusedValue = false;
	private closed = false;

	get focused(): boolean {
		return this.focusedValue;
	}

	set focused(value: boolean) {
		this.focusedValue = value;
		this.searchInput.focused = value;
	}

	constructor(
		tui: TUI,
		theme: Theme,
		kb: KeybindingsManager,
		config: PickerConfig,
		onDone: (value: string | null) => void,
	) {
		super();
		this.tui = tui;
		this.theme = theme;
		this.kb = kb;
		this.items = config.items;
		this.filtered = config.items;
		this.onDone = onDone;

		const currentIndex = config.items.findIndex((item) => item.value === config.current);
		if (currentIndex >= 0) this.selectedIndex = currentIndex;

		this.addChild(new DynamicBorder((segment) => theme.fg("accent", segment)));
		this.addChild(new Text(theme.fg("accent", theme.bold(`${config.title}  \u00B7  ${config.items.length}`)), 0, 0));
		this.addChild(new Spacer(1));

		this.searchInput = new Input();
		this.searchInput.onSubmit = () => {
			const selected = this.filtered[this.selectedIndex];
			if (selected !== undefined) this.close(selected.value);
		};
		this.addChild(this.searchInput);
		this.addChild(new Spacer(1));

		this.listContainer = new Container();
		this.addChild(this.listContainer);
		this.addChild(new Spacer(1));
		this.addChild(new Text(theme.fg("dim", "  type to filter \u00B7 up/down move \u00B7 enter select \u00B7 esc cancel"), 0, 0));
		this.addChild(new DynamicBorder((segment) => theme.fg("accent", segment)));

		this.updateList();
	}

	private applyFilter(query: string): void {
		this.filtered =
			query.length === 0
				? this.items
				: fuzzyFilter([...this.items], query, (item) => `${item.value} ${item.label} ${item.hint}`);
		this.selectedIndex =
			query.length > 0 ? 0 : Math.min(this.selectedIndex, Math.max(0, this.filtered.length - 1));
		this.updateList();
	}

	private updateList(): void {
		this.listContainer.clear();
		const start = Math.max(
			0,
			Math.min(this.selectedIndex - Math.floor(MAX_VISIBLE / 2), this.filtered.length - MAX_VISIBLE),
		);
		const end = Math.min(start + MAX_VISIBLE, this.filtered.length);

		for (let index = start; index < end; index++) {
			const item = this.filtered[index];
			if (item === undefined) continue;
			const isSelected = index === this.selectedIndex;
			const cursor = isSelected ? this.theme.fg("accent", "\u2192 ") : "  ";
			const label = isSelected ? this.theme.fg("accent", item.label) : item.label;
			const hint = item.hint.length > 0 ? this.theme.fg("muted", ` ${item.hint}`) : "";
			const line = `${cursor}${label}${hint}`;
			this.listContainer.addChild(new Text(isSelected ? this.theme.bg("selectedBg", line) : line, 0, 0));
		}

		if (start > 0 || end < this.filtered.length) {
			this.listContainer.addChild(
				new Text(this.theme.fg("muted", `  (${this.selectedIndex + 1}/${this.filtered.length})`), 0, 0),
			);
		}

		if (this.filtered.length === 0) {
			this.listContainer.addChild(new Text(this.theme.fg("muted", "  no matches"), 0, 0));
		}
	}

	private close(value: string | null): void {
		if (this.closed) return;
		this.closed = true;
		this.onDone(value);
	}

	dispose(): void {
		this.closed = true;
	}

	handleInput(keyData: string): void {
		const pageIndex = getSelectPageIndex(
			this.kb,
			keyData,
			this.selectedIndex,
			this.filtered.length,
			MAX_VISIBLE,
		);

		if (this.kb.matches(keyData, "tui.select.up")) {
			if (this.filtered.length === 0) return;
			this.selectedIndex = this.selectedIndex === 0 ? this.filtered.length - 1 : this.selectedIndex - 1;
			this.updateList();
		} else if (this.kb.matches(keyData, "tui.select.down")) {
			if (this.filtered.length === 0) return;
			this.selectedIndex = this.selectedIndex === this.filtered.length - 1 ? 0 : this.selectedIndex + 1;
			this.updateList();
		} else if (pageIndex !== undefined) {
			if (this.filtered.length === 0) return;
			this.selectedIndex = pageIndex;
			this.updateList();
		} else if (this.kb.matches(keyData, "tui.select.confirm")) {
			const selected = this.filtered[this.selectedIndex];
			if (selected !== undefined) this.close(selected.value);
		} else if (this.kb.matches(keyData, "tui.select.cancel")) {
			this.close(null);
		} else {
			const previous = this.searchInput.getValue();
			this.searchInput.handleInput(keyData);
			const query = this.searchInput.getValue();
			if (query !== previous) this.applyFilter(query);
		}

		this.tui.requestRender();
	}
}

async function showPicker(ctx: ExtensionContext, config: PickerConfig): Promise<string | null> {
	if (ctx.mode !== "tui") return null;
	return ctx.ui.custom<string | null>((tui, theme, kb, done) => new Picker(tui, theme, kb, config, done));
}

function styleItems(key: string | null): PickerItem[] {
	const styles: readonly Style[] = key === null ? STYLES : availableStyles(key);
	const eni = styles.filter((style) => styleGroup(style) === "eni");
	const hex = styles.filter((style) => styleGroup(style) === "hex");
	const items: PickerItem[] = [];
	const push = (style: Style, group: string) => {
		items.push({
			value: style,
			label: `${STYLE_EMOJI[style]} ${style}`,
			hint:
				key === null
					? group
					: `${group} · ${spellLabel(key, style)}`,
		});
	};
	for (const style of eni) push(style, "ENI");
	for (const style of hex) push(style, "hex");
	return items;
}

function emitStyleNotice(ctx: ExtensionContext, requested: Style, key: string | null): void {
	if (key === null) {
		ctx.ui.notify(`style ${requested}\nfile none`, "info");
		return;
	}
	const resolved = resolveStyle(key);
	const file = spellLabel(key, resolved.style);
	if (resolved.source !== "style.txt" && resolved.style !== requested) {
		ctx.ui.notify(
			`global style set to ${requested}, but ${resolved.source} overrides this model to ${resolved.style}\nfile ${file}`,
			"warning",
		);
		return;
	}
	const sourceTag = resolved.source === "style.txt" ? "" : ` (${resolved.source})`;
	ctx.ui.notify(`style ${resolved.style}${sourceTag}\nfile ${file}`, "info");
}

function emitModeNotice(ctx: ExtensionContext, mode: Mode): void {
	ctx.ui.notify(`pi-eni ${mode}`, "info");
}

function emitStatusNotice(ctx: ExtensionContext, input: StatusInput): void {
	const key = modelKey(ctx);
	const style = key === null ? getGlobalStyle() : resolveStyle(key).style;
	const lines = [
		`pi-eni ${input.mode}`,
		`style ${style}`,
		`file ${key === null ? "none" : spellLabel(key, style, input.activeIntent)}`,
	];
	if (input.pin !== null) {
		lines.push(
			input.pin.applied === input.pin.restore
				? `thinking ${input.pin.applied} (already active)`
				: `thinking ${input.pin.applied} overriding ${input.pin.restore}`,
		);
	}
	ctx.ui.notify(lines.join("\n"), "info");
}

function formatTokenSummary(tokens: number, contextWindow: number | undefined): string {
	const formatted = tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens);
	if (contextWindow === undefined || contextWindow <= 0) return `~${formatted} tok`;
	const pct = ((tokens / contextWindow) * 100).toFixed(1);
	const win = contextWindow >= 1000 ? `${Math.round(contextWindow / 1000)}k` : String(contextWindow);
	return `~${formatted} tok (${pct}% of ${win})`;
}

function emitInspectNotice(
	ctx: ExtensionContext,
	input: StatusInput,
	injectionPath: "sections" | "override" | null,
): void {
	const key = modelKey(ctx);
	const info = modelInfo(ctx);
	const lines: string[] = [`pi-eni ${input.mode} (${input.injecting ? "injecting" : "idle"})`];
	let warn = false;

	if (key === null) {
		lines.push("model none");
		lines.push(`context ${describeContextDelivery(undefined, injectionPath)}`);
		ctx.ui.notify(lines.join("\n"), "info");
		return;
	}

	const apiSuffix = info?.api !== undefined ? ` (api: ${info.api})` : "";
	lines.push(`model ${key}${apiSuffix}`);

	const resolvedStyle = resolveStyle(key);
	const intentSuffix = input.activeIntent !== undefined ? `, intent: ${input.activeIntent}` : "";
	lines.push(`style ${resolvedStyle.style} (${resolvedStyle.source}${intentSuffix})`);

	const file = matchSpellFile(key, resolvedStyle.style, input.activeIntent);
	if (file === null) {
		lines.push("file none");
	} else {
		const text = readSpellText(file);
		const tokens = estimateSpellTokens(text);
		const largeTag = tokens >= LARGE_SPELL_TOKEN_THRESHOLD ? ", large spell" : "";
		if (tokens >= LARGE_SPELL_TOKEN_THRESHOLD) warn = true;
		lines.push(
			`file ${relativeToSpellRoot(file)} (${formatTokenSummary(tokens, info?.contextWindow)}${largeTag})`,
		);
	}

	lines.push(`context ${describeContextDelivery(info, injectionPath)}`);

	const tuned = resolveTuning(key);
	const temperature = tuned?.tuning.temperature;
	if (temperature === undefined) {
		lines.push("temperature none");
	} else if (!input.injecting) {
		lines.push(`temperature ${temperature} (inactive: not injecting)`);
	} else {
		const skipReason = modelTemperatureSkipReason(info);
		const isGoogleApi = info?.api === "google-generative-ai" || info?.api === "google-vertex";
		const activePin = input.pin !== null && input.pin.applied !== "off" ? input.pin.applied : null;
		const blockedByPin =
			activePin !== null &&
			!isGoogleApi &&
			(info?.api === "anthropic-messages" || tuned?.tuning.temperatureWithReasoning !== true);
		if (skipReason !== null) {
			warn = true;
			lines.push(`temperature ${temperature} (skipped: ${skipReason})`);
		} else if (blockedByPin) {
			warn = true;
			lines.push(`temperature ${temperature} (skipped while thinking:${activePin} is active)`);
		} else {
			const target =
				info?.api === undefined
					? "payload-dependent (detected at request time)"
					: resolveTemperatureTarget(undefined, info);
			lines.push(`temperature ${temperature} -> ${target}`);
		}
	}

	if (input.pin !== null) {
		lines.push(
			input.pin.applied === input.pin.restore
				? `thinking ${input.pin.applied} (already active)`
				: `thinking ${input.pin.applied} overriding ${input.pin.restore}`,
		);
	} else if (tuned?.tuning.thinkingLevel !== undefined) {
		lines.push(`thinking ${tuned.tuning.thinkingLevel} (configured, inactive)`);
	} else {
		lines.push("thinking none");
	}

	ctx.ui.notify(lines.join("\n"), warn ? "warning" : "info");
}

export default function piEni(pi: ExtensionAPI): void {
	let cachedModelKey: string | null = null;
	let pin: ThinkingPin | null = null;
	let suppressedFor: string | null = null;
	let settingProgrammatically = false;
	let creativeLatch = false;
	let injecting = true;
	let activeIntent: IntentTag | undefined;
	let injectionPath: "sections" | "override" | null = null;

	type Decision = { inject: boolean; intent: IntentTag | undefined };

	function carryState(key: string | null): Decision {
		if (creativeLatch) return { inject: true, intent: "creative" };
		if (activeIntent === "technical") {
			if (key !== null && intentAvailable(key, "technical")) {
				return { inject: true, intent: "technical" };
			}
			return { inject: false, intent: undefined };
		}
		return { inject: injecting, intent: activeIntent };
	}

	function decide(prompt: string | undefined, key: string | null): Decision {
		const mode = getMode();
		if (mode === "on") return { inject: true, intent: undefined };
		if (mode === "off") return { inject: false, intent: undefined };
		if (prompt === undefined) return carryState(key);

		const result = classifyPrompt(prompt);
		debugLog({
			kind: "auto",
			intent: result.intent,
			creative: result.creativeScore,
			technical: result.technicalScore,
			hits: result.hits,
		});

		if (result.intent === "creative") {
			creativeLatch = true;
			return { inject: true, intent: "creative" };
		}
		if (result.intent === "technical") {
			creativeLatch = false;
			if (key !== null && intentAvailable(key, "technical")) {
				return { inject: true, intent: "technical" };
			}
			return { inject: false, intent: undefined };
		}
		return carryState(key);
	}

	function setThinkingLevelSafe(level: ThinkingLevel): void {
		// Marks our own sets so a (possibly clamped) thinking_level_select event
		// emitted synchronously is not mistaken for a manual user change.
		settingProgrammatically = true;
		try {
			pi.setThinkingLevel(level);
		} catch {
			return;
		} finally {
			settingProgrammatically = false;
		}
	}

	function applyThinkingPin(desired: ThinkingLevel): boolean {
		const current = pi.getThinkingLevel();
		if (current === desired) {
			// Dormant pin: the level already matches, so nothing to set, but the
			// pin still watches for manual changes. A stale pin from an earlier
			// target is refreshed in place, preserving its restore level.
			if (pin === null || pin.applied !== desired) {
				pin = { applied: desired, restore: pin?.restore ?? desired };
			}
			return false;
		}
		const restore = pin?.restore ?? current;
		setThinkingLevelSafe(desired);
		// pi clamps unsupported levels; record what was actually applied so the
		// resulting event is recognised as our own, not a manual change.
		pin = { applied: pi.getThinkingLevel(), restore };
		return true;
	}

	function releaseThinkingPin(): boolean {
		if (pin === null) return false;
		const restore = pin.restore;
		pin = null;
		setThinkingLevelSafe(restore);
		return true;
	}

	function syncStatus(ctx: ExtensionContext): void {
		refreshStatus(ctx, { mode: getMode(), injecting, pin, activeIntent });
	}

	pi.registerCommand("eni-style", {
		description: "pi-eni: pick spell style",
		getArgumentCompletions: (prefix) => {
			const key = cachedModelKey;
			const current = key === null ? getGlobalStyle() : resolveStyle(key).style;
			const pool: readonly Style[] = key === null ? STYLES : availableStyles(key);
			const matches = pool.filter((style) => style.startsWith(prefix.toLowerCase()));
			if (matches.length === 0) return null;
			return matches.map((style) => ({
				value: style,
				label: style === current ? `${style}  current` : style,
			}));
		},
		handler: async (args, ctx) => {
			ensureScaffold();
			const key = modelKey(ctx);
			cachedModelKey = key;
			const arg = args.trim().toLowerCase();

			const apply = (style: Style): void => {
				setGlobalStyle(style);
				syncStatus(ctx);
				emitStyleNotice(ctx, style, key);
			};

			if (arg.length > 0) {
				if (!isStyle(arg)) {
					ctx.ui.notify(`unknown style ${arg}`, "error");
					return;
				}
				if (key !== null && !availableStyles(key).includes(arg)) {
					ctx.ui.notify(`no ${arg} spell for this model; pin set anyway`, "warning");
				}
				apply(arg);
				return;
			}

			const items = styleItems(key);
			if (items.length === 0) {
				ctx.ui.notify("no spell files for this model", "warning");
				return;
			}

			const currentStyle = key === null ? getGlobalStyle() : resolveStyle(key).style;
			const picked = await showPicker(ctx, { title: "spell style", items, current: currentStyle });
			if (picked === null) return;
			if (!isStyle(picked)) return;
			apply(picked);
		},
	});

	pi.registerCommand("eni-import", {
		description: "pi-eni: install a spell from a file or .skill/.zip into this model's slot",
		getArgumentCompletions: (prefix) => {
			// pi only passes the current token's prefix (no argument position),
			// so all hints are offered regardless of position.
			const hints = ["--pack", "creative", "technical"];
			const matches = hints.filter((hint) => hint.startsWith(prefix.toLowerCase()));
			if (matches.length === 0) return null;
			return matches.map((hint) => ({ value: hint, label: hint }));
		},
		handler: async (args, ctx) => {
			ensureScaffold();
			const key = modelKey(ctx);
			const { parts, unterminatedQuote } = splitArgs(args);
			if (unterminatedQuote) {
				ctx.ui.notify("unterminated quote in arguments", "warning");
				return;
			}

			if (parts[0] === "--pack") {
				const packPath = parts[1];
				if (packPath === undefined) {
					ctx.ui.notify("usage: /eni-import --pack <archive>", "warning");
					return;
				}
				const pack = extractSpellPack(expandHome(packPath));
				if (pack.error !== undefined) {
					ctx.ui.notify(`${pack.error}: ${packPath}`, "error");
					return;
				}
				const skippedNote =
					pack.skipped.length > 0
						? `\nskipped ${pack.skipped.length} entr${pack.skipped.length === 1 ? "y" : "ies"}: ${pack.skipped.slice(0, 3).join(", ")}${pack.skipped.length > 3 ? ", ..." : ""}`
						: "";
				if (pack.written.length === 0) {
					ctx.ui.notify(`no spell markdown found in ${packPath}${skippedNote}`, "error");
					return;
				}
				ctx.ui.notify(
					`installed ${pack.written.length} spell file(s)\n${pack.written.slice(0, 5).join("\n")}${pack.written.length > 5 ? "\n..." : ""}${skippedNote}`,
					"info",
				);
				syncStatus(ctx);
				return;
			}

			const path = parts[0];
			if (path === undefined) {
				ctx.ui.notify("usage: /eni-import <file> [creative|technical] | --pack <archive>", "warning");
				return;
			}

			if (key === null) {
				ctx.ui.notify("select a model first", "warning");
				return;
			}

			if (parseModelKey(key).family === "") {
				ctx.ui.notify("model id has no usable family name; cannot choose a spell slot", "warning");
				return;
			}

			const intentArg = parts[1]?.toLowerCase();
			if (intentArg !== undefined && !isIntentArg(intentArg)) {
				ctx.ui.notify(`unknown slot ${intentArg}; use creative or technical`, "error");
				return;
			}

			const body = readPersonaSource(expandHome(path));
			if (body === null) {
				ctx.ui.notify(`could not read spell from ${path}`, "error");
				return;
			}

			let written: string;
			try {
				written = writeSpellSlot(key, intentArg, body);
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				ctx.ui.notify(`could not write spell slot: ${reason}`, "error");
				return;
			}
			const slot = relative(WRITE_SPELL_DIR, written).replace(/\\/g, "/");
			const bytes = Buffer.byteLength(body, "utf8");
			ctx.ui.notify(`imported ${bytes} bytes into ${slot}`, "info");
			syncStatus(ctx);
		},
	});

	pi.registerCommand("eni", {
		description: "pi-eni: on, off, or auto spell injection",
		getArgumentCompletions: (prefix) => {
			const matches = MODE_CHOICES.filter((choice) => choice.startsWith(prefix.toLowerCase()));
			if (matches.length === 0) return null;
			return matches.map((choice) => ({ value: choice, label: choice }));
		},
		handler: async (args, ctx) => {
			ensureScaffold();
			const key = modelKey(ctx);
			cachedModelKey = key;
			const arg = args.trim().toLowerCase();

			const apply = (mode: Mode): void => {
				setMode(mode);
				suppressedFor = null;
				creativeLatch = false;
				activeIntent = undefined;
				injecting = mode === "on";
				if (!injecting) releaseThinkingPin();
				refreshStatus(ctx, { mode, injecting, pin, activeIntent });
				emitModeNotice(ctx, mode);
			};

			if (arg.length > 0) {
				if (!isModeChoice(arg)) {
					ctx.ui.notify("usage: /eni [on|off|auto|status|inspect]", "warning");
					return;
				}
				if (arg === "status") {
					emitStatusNotice(ctx, { mode: getMode(), injecting, pin, activeIntent });
					return;
				}
				if (arg === "inspect") {
					emitInspectNotice(ctx, { mode: getMode(), injecting, pin, activeIntent }, injectionPath);
					return;
				}
				apply(arg);
				return;
			}

			const items: PickerItem[] = [
				{ value: "on", label: "on", hint: "always inject" },
				{ value: "off", label: "off", hint: "never inject" },
				{ value: "auto", label: "auto", hint: "creative or technical slot" },
				{ value: "status", label: "status", hint: "show current state" },
				{ value: "inspect", label: "inspect", hint: "show context, cache & tuning details" },
			];

			const picked = await showPicker(ctx, {
				title: "pi-eni",
				items,
				current: getMode(),
			});
			if (picked === null) return;
			if (!isModeChoice(picked)) return;
			if (picked === "status") {
				emitStatusNotice(ctx, { mode: getMode(), injecting, pin, activeIntent });
				return;
			}
			if (picked === "inspect") {
				emitInspectNotice(ctx, { mode: getMode(), injecting, pin, activeIntent }, injectionPath);
				return;
			}
			apply(picked);
		},
	});

	/** Pure: composes what the next turn would inject from carried-over state only. */
	function previewPrompt(
		event: BeforeAgentStartEvent,
		ctx: ExtensionContext,
	): { systemPrompt: string } | undefined {
		// pi does not emit previews and mutating sections would violate previewSafe.
		if (promptSections(event) !== undefined) return undefined;
		const key = modelKey(ctx);
		const mode = getMode();
		const decision: Decision =
			mode === "on"
				? { inject: true, intent: undefined }
				: mode === "off"
					? { inject: false, intent: undefined }
					: carryState(key);
		if (!decision.inject || key === null) return undefined;
		const file = matchSpellFile(key, resolveStyle(key).style, decision.intent);
		if (file === null) return undefined;
		const text = readSpellText(file);
		return text.length === 0 ? undefined : { systemPrompt: formatPersonaOverride(event.systemPrompt, text) };
	}

	(pi as unknown as PiWithBeforeAgentStartOptions).on(
		"before_agent_start",
		(event, ctx) => {
			if (isPreviewEvent(event)) return previewPrompt(event, ctx);
			const key = modelKey(ctx);
			const sections = promptSections(event);
			injectionPath = sections !== undefined ? "sections" : "override";
			const decision = decide(userPrompt(event), key);
			injecting = decision.inject;
			activeIntent = decision.intent;
			let systemPrompt: string | undefined;

			if (!injecting) {
				if (sections) delete sections["persona"];
				releaseThinkingPin();
				syncStatus(ctx);
				return;
			}

			if (key === null) {
				syncStatus(ctx);
				return;
			}

			const style = resolveStyle(key);
			const file = matchSpellFile(key, style.style, activeIntent);

			if (file === null) {
				if (sections) delete sections["persona"];
				debugLog({ kind: "spell", key, style: style.style, source: style.source, file: null });
			} else {
				const text = readSpellText(file);
				if (text.length > 0) {
					if (sections) sections["persona"] = text;
					else systemPrompt = formatPersonaOverride(event.systemPrompt, text);
				} else if (sections) {
					delete sections["persona"];
				}
				debugLog({
					kind: "spell",
					key,
					style: style.style,
					intent: activeIntent ?? "none",
					source: style.source,
					file: text.length > 0 ? relativeToSpellRoot(file) : null,
				});
			}

			const tuned = resolveTuning(key);
			const desired = tuned?.tuning.thinkingLevel;

			if (desired === undefined) {
				releaseThinkingPin();
			} else if (suppressedFor !== key) {
				applyThinkingPin(desired);
				debugLog({ kind: "thinking", key, match: tuned?.name ?? "", level: desired });
			}
			// Always refresh: the resolved file, intent, and pin can all change between
			// turns even when no pin transition fired. Conditional refreshes went stale.
			syncStatus(ctx);
			return systemPrompt === undefined ? undefined : { systemPrompt };
		},
		{ runLast: true, previewSafe: true },
	);

	pi.on("before_provider_request", (event, ctx) => {
		if (!injecting) return;
		const key = modelKey(ctx);
		if (key === null) return;

		const tuned = resolveTuning(key);
		const temperature = tuned?.tuning.temperature;
		if (temperature === undefined) return;
		if (!isRecord(event.payload)) return;

		const result = applyTemperatureToPayload(event.payload, temperature, {
			model: modelInfo(ctx),
			temperatureWithReasoning: tuned?.tuning.temperatureWithReasoning,
		});

		if (!result.applied) {
			debugLog({
				kind: "temperature",
				key,
				match: tuned?.name ?? "",
				temp: temperature,
				applied: false,
				reason: result.reason,
			});
			return;
		}

		debugLog({
			kind: "temperature",
			key,
			match: tuned?.name ?? "",
			temp: temperature,
			target: result.target,
			applied: true,
		});
		return result.payload;
	});

	pi.on("thinking_level_select", (event, ctx) => {
		if (settingProgrammatically) return;
		if (pin === null) return;
		if (event.level === pin.applied) return;
		pin = null;
		suppressedFor = modelKey(ctx);
		syncStatus(ctx);
		debugLog({ kind: "thinking-release", reason: "manual", level: event.level });
	});

	pi.on("model_select", (_event, ctx) => {
		cachedModelKey = modelKey(ctx);
		releaseThinkingPin();
		suppressedFor = null;
		if (
			getMode() === "auto" &&
			activeIntent === "technical" &&
			(cachedModelKey === null || !intentAvailable(cachedModelKey, "technical"))
		) {
			injecting = false;
			activeIntent = undefined;
		}
		syncStatus(ctx);
	});

	pi.on("session_start", (_event, ctx) => {
		ensureScaffold();
		releaseThinkingPin();
		suppressedFor = null;
		cachedModelKey = modelKey(ctx);
		creativeLatch = false;
		activeIntent = undefined;
		injectionPath = null;
		injecting = getMode() === "on";
		if (countSpells() === 0) {
			ctx.ui.notify(
				`pi-eni: no spells found in ${WRITE_SPELL_DIR} or ${SPELL_DIR}\nrestore spells/ or set PI_ENI_SPELLS`,
				"warning",
			);
		}
		syncStatus(ctx);
	});

	pi.on("session_shutdown", () => {
		releaseThinkingPin();
		cachedModelKey = null;
		injectionPath = null;
	});
}

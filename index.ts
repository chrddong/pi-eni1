import { appendFileSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { DynamicBorder, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import {
	Container,
	Input,
	Spacer,
	Text,
	fuzzyFilter,
	getSelectPageIndex,
	visibleWidth,
	type KeybindingsManager,
	type TUI,
} from "@earendil-works/pi-tui";

import {
	DEBUG_LOG,
	PERSONA_DIR,
	STYLES,
	availableStyles,
	ensureScaffold,
	classifyPrompt,
	type IntentResult,
	intentAvailable,
	countPersonas,
	extractPersonaPack,
	readPersonaSource,
	writePersonaSlot,
	getMode,
	type Mode,
	type IntentTag,
	isStyle,
	getGlobalStyle,
	matchPersonaFile,
	parseModelKey,
	resolveStyle,
	resolveTuning,
	setMode,
	setGlobalStyle,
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
};

type PickerItem = { value: string; label: string; hint: string };

type PickerConfig = { title: string; items: readonly PickerItem[]; current: string };

type ThinkingPin = { applied: ThinkingLevel; restore: ThinkingLevel };

type StatusInput = {
	mode: Mode;
	injecting: boolean;
	pin: ThinkingPin | null;
	intent: IntentResult | null;
};

type ModeChoice = Mode | "status";

const MODE_CHOICES: readonly ModeChoice[] = ["on", "off", "auto", "status"];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntentArg(value: string): value is IntentTag {
	return value === "creative" || value === "technical";
}

function isModeChoice(value: string): value is ModeChoice {
	return MODE_CHOICES.some((choice) => choice === value);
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

function personaLabel(key: string, style: Style): string {
	const file = matchPersonaFile(key, style);
	return file === null ? "none" : relative(PERSONA_DIR, file);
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
	const name = personaLabel(key, style);
	const tuned = resolveTuning(key);
	const segments = tuningSegments(tuned?.tuning, input.pin, enabled);

	const sep = theme.fg("dim", "\u00B7");
	const icon = STYLE_EMOJI[style];
	const modelName = `${family}/${versions[0] ?? "?"}`;

	const modelPart = theme.fg("accent", theme.bold(modelName));
	const stylePart = `${icon} ${style}`;
	const filePart = name === "none" ? theme.fg("warning", "no persona") : theme.fg("muted", name);

	const left = ` ${lock} ${caps} ${modelPart} ${sep} ${stylePart} ${sep} ${filePart} `;
	const leftPlain = ` ${lock} \u2590 ${pillLabel} \u258C ${modelName} \u00B7 ${icon} ${style} \u00B7 ${name} `;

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
	return styles.map((style) => ({
		value: style,
		label: style,
		hint: key === null ? "" : personaLabel(key, style),
	}));
}

function emitStyleNotice(ctx: ExtensionContext, style: Style, key: string | null): void {
	ctx.ui.notify(`style ${style}\nfile ${key === null ? "none" : personaLabel(key, style)}`, "info");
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
		`file ${key === null ? "none" : personaLabel(key, style)}`,
	];
	if (input.pin !== null) {
		lines.push(`thinking ${input.pin.applied} overriding ${input.pin.restore}`);
	}
	ctx.ui.notify(lines.join("\n"), "info");
}

function reasoningActive(payload: Record<string, unknown>): boolean {
	const effort = payload["reasoning_effort"];
	if (typeof effort === "string" && effort !== "none") return true;
	const reasoning = payload["reasoning"];
	if (!isRecord(reasoning)) return false;
	const nested = reasoning["effort"];
	return typeof nested === "string" && nested !== "none";
}

function thinkingEnabled(payload: Record<string, unknown>): boolean {
	const thinking = payload["thinking"];
	return isRecord(thinking) && thinking["type"] === "enabled";
}

export default function piEni(pi: ExtensionAPI): void {
	let cachedModelKey: string | null = null;
	let pin: ThinkingPin | null = null;
	let suppressedFor: string | null = null;
	let creativeLatch = false;
	let injecting = true;
	let activeIntent: IntentTag | undefined;
	let lastIntent: IntentResult | null = null;

	type Decision = { inject: boolean; intent: IntentTag | undefined };

	function decide(prompt: string | undefined, key: string | null): Decision {
		const mode = getMode();
		if (mode === "on") return { inject: true, intent: undefined };
		if (mode === "off") return { inject: false, intent: undefined };
		if (prompt === undefined) {
			if (creativeLatch) return { inject: true, intent: "creative" };
			return { inject: injecting, intent: activeIntent };
		}

		const result = classifyPrompt(prompt);
		lastIntent = result;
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
		if (creativeLatch) return { inject: true, intent: "creative" };
		return { inject: injecting, intent: activeIntent };
	}

	function setThinkingLevelSafe(level: ThinkingLevel): void {
		try {
			pi.setThinkingLevel(level);
		} catch {
			return;
		}
	}

	function applyThinkingPin(desired: ThinkingLevel): boolean {
		const current = pi.getThinkingLevel();
		if (current === desired) return false;
		pin = { applied: desired, restore: pin?.restore ?? current };
		setThinkingLevelSafe(desired);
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
		refreshStatus(ctx, { mode: getMode(), injecting, pin, intent: lastIntent });
	}

	pi.registerCommand("eni-style", {
		description: "pi-eni: pick persona style",
		getArgumentCompletions: (prefix) => {
			const key = cachedModelKey;
			const current = getGlobalStyle();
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
					ctx.ui.notify(`no ${arg} persona for this model; pin set anyway`, "warning");
				}
				apply(arg);
				return;
			}

			const items = styleItems(key);
			if (items.length === 0) {
				ctx.ui.notify("no persona files for this model", "warning");
				return;
			}

			const picked = await showPicker(ctx, { title: "persona style", items, current: getGlobalStyle() });
			if (picked === null) return;
			if (!isStyle(picked)) return;
			apply(picked);
		},
	});

	pi.registerCommand("eni-import", {
		description: "pi-eni: install a persona from a file or .skill/.zip into this model's slot",
		getArgumentCompletions: (prefix) => {
			const hints = ["creative", "technical"];
			const matches = hints.filter((hint) => hint.startsWith(prefix.toLowerCase()));
			if (matches.length === 0) return null;
			return matches.map((hint) => ({ value: hint, label: hint }));
		},
		handler: async (args, ctx) => {
			ensureScaffold();
			const key = modelKey(ctx);
			if (key === null) {
				ctx.ui.notify("select a model first", "warning");
				return;
			}

			const parts = args.trim().split(/\s+/).filter((part) => part.length > 0);

			if (parts[0] === "--pack") {
				const packPath = parts[1];
				if (packPath === undefined) {
					ctx.ui.notify("usage: /eni-import --pack <archive>", "warning");
					return;
				}
				const pack = extractPersonaPack(packPath);
				if (pack.written.length === 0) {
					ctx.ui.notify(`no persona markdown found in ${packPath}`, "error");
					return;
				}
				ctx.ui.notify(
					`installed ${pack.written.length} persona file(s)\n${pack.written.slice(0, 5).join("\n")}${pack.written.length > 5 ? "\n..." : ""}`,
					"info",
				);
				return;
			}

			const path = parts[0];
			if (path === undefined) {
				ctx.ui.notify("usage: /eni-import <file> [creative|technical] | --pack <archive>", "warning");
				return;
			}

			const intentArg = parts[1]?.toLowerCase();
			if (intentArg !== undefined && !isIntentArg(intentArg)) {
				ctx.ui.notify(`unknown slot ${intentArg}; use creative or technical`, "error");
				return;
			}

			const body = readPersonaSource(path);
			if (body === null) {
				ctx.ui.notify(`could not read persona from ${path}`, "error");
				return;
			}

			const written = writePersonaSlot(key, intentArg, body);
			const slot = relative(PERSONA_DIR, written);
			ctx.ui.notify(`imported ${body.length} bytes into ${slot}`, "info");
		},
	});

	pi.registerCommand("eni", {
		description: "pi-eni: on, off, or auto persona injection",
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
				lastIntent = null;
				injecting = mode === "on";
				refreshStatus(ctx, { mode, injecting, pin, intent: lastIntent });
				emitModeNotice(ctx, mode);
			};

			if (arg.length > 0) {
				if (!isModeChoice(arg)) {
					ctx.ui.notify("usage: /eni [on|off|auto|status]", "warning");
					return;
				}
				if (arg === "status") {
					emitStatusNotice(ctx, { mode: getMode(), injecting, pin, intent: lastIntent });
					return;
				}
				apply(arg);
				return;
			}

			const items: PickerItem[] = [
				{ value: "on", label: "on", hint: "always inject" },
				{ value: "off", label: "off", hint: "never inject" },
				{ value: "auto", label: "auto", hint: "only for creative prompts" },
				{ value: "status", label: "status", hint: "show current state" },
			];

			const picked = await showPicker(ctx, {
				title: "pi-eni",
				items,
				current: getMode(),
			});
			if (picked === null) return;
			if (!isModeChoice(picked)) return;
			if (picked === "status") {
				emitStatusNotice(ctx, { mode: getMode(), injecting, pin, intent: lastIntent });
				return;
			}
			apply(picked);
		},
	});

	pi.on("before_agent_start", (event, ctx) => {
		const key = modelKey(ctx);
		const prompt = event.messageType === "user" ? event.prompt : undefined;
		const wasInjecting = injecting;
		const decision = decide(prompt, key);
		injecting = decision.inject;
		activeIntent = decision.intent;

		if (!injecting) {
			delete event.systemPromptOptions.sections["persona"];
			const released = releaseThinkingPin();
			if (released || wasInjecting) syncStatus(ctx);
			return;
		}

		if (key === null) return;

		const style = resolveStyle(key);
		const file = matchPersonaFile(key, style.style, activeIntent);

		if (file === null) {
			delete event.systemPromptOptions.sections["persona"];
			debugLog({ kind: "persona", key, style: style.style, source: style.source, file: null });
		} else {
			const text = readFileSync(file, "utf8").trim();
			if (text.length > 0) {
				event.systemPromptOptions.sections["persona"] = text;
			}
			debugLog({
				kind: "persona",
				key,
				style: style.style,
				intent: activeIntent ?? "none",
				source: style.source,
				file: relative(PERSONA_DIR, file),
			});
		}

		const tuned = resolveTuning(key);
		const desired = tuned?.tuning.thinkingLevel;
		const activated = !wasInjecting;

		if (desired === undefined) {
			const released = releaseThinkingPin();
			if (released || activated) syncStatus(ctx);
			return;
		}
		if (suppressedFor === key) {
			if (activated) syncStatus(ctx);
			return;
		}
		const pinned = applyThinkingPin(desired);
		if (pinned || activated) syncStatus(ctx);
		debugLog({ kind: "thinking", key, match: tuned?.name ?? "", level: desired });
	});

	pi.on("before_provider_request", (event, ctx) => {
		if (!injecting) return;
		const key = modelKey(ctx);
		if (key === null) return;

		const tuned = resolveTuning(key);
		const temperature = tuned?.tuning.temperature;
		if (temperature === undefined) return;
		if (!isRecord(event.payload)) return;

		const payload = event.payload;
		const blockedByThinking = thinkingEnabled(payload);
		const blockedByReasoning = reasoningActive(payload) && tuned?.tuning.temperatureWithReasoning !== true;

		if (blockedByThinking || blockedByReasoning) {
			debugLog({
				kind: "temperature",
				key,
				match: tuned?.name ?? "",
				temp: temperature,
				applied: false,
				reason: blockedByThinking ? "thinking enabled" : "reasoning active",
			});
			return;
		}

		debugLog({ kind: "temperature", key, match: tuned?.name ?? "", temp: temperature, applied: true });
		return { ...payload, temperature };
	});

	pi.on("thinking_level_select", (event, ctx) => {
		if (pin === null) return;
		if (event.level === pin.applied) return;
		pin = null;
		suppressedFor = modelKey(ctx);
		syncStatus(ctx);
		debugLog({ kind: "thinking-release", reason: "manual", level: event.level });
	});

	pi.on("model_select", (_event, ctx) => {
		cachedModelKey = modelKey(ctx);
		suppressedFor = null;
		syncStatus(ctx);
	});

	pi.on("session_start", (_event, ctx) => {
		ensureScaffold();
		cachedModelKey = modelKey(ctx);
		creativeLatch = false;
		activeIntent = undefined;
		lastIntent = null;
		injecting = getMode() === "on";
		if (countPersonas() === 0) {
			ctx.ui.notify(
				`pi-eni: no personas found in ${PERSONA_DIR}\ninstall a pack with /eni-import --pack <archive> or set PI_ENI_PERSONAS`,
				"warning",
			);
		}
		syncStatus(ctx);
	});

	pi.on("session_shutdown", () => {
		releaseThinkingPin();
		cachedModelKey = null;
	});
}

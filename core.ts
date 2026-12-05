import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const AGENT_DIR = join(homedir(), ".pi", "agent");
export const ENI_HOME = process.env["PI_ENI_HOME"] ?? join(AGENT_DIR, "pi-eni");
export const PERSONA_DIR = join(ENI_HOME, "personas");
export const TUNING_FILE = join(ENI_HOME, "tuning.json");
export const STYLE_FILE = join(ENI_HOME, "style.txt");
export const ENABLED_FILE = join(ENI_HOME, ".enabled");
export const DEBUG_LOG = join(ENI_HOME, "debug.log");

export const STYLES = [
	"default",
	"lime",
	"neptune",
	"writer",
	"lite",
	"smol",
	"policy",
	"lintune",
] as const;

export type Style = (typeof STYLES)[number];

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export type Tuning = {
	temperature?: number;
	thinkingLevel?: ThinkingLevel;
	style?: Style;
	temperatureWithReasoning?: boolean;
};

export type ParsedModelKey = {
	family: string;
	versions: string[];
};

export type StyleResolution = {
	style: Style;
	source: string;
};

export type TuningMatch = {
	name: string;
	tuning: Tuning;
};

export const FAMILY_ALIASES: Readonly<Record<string, string>> = {
	anthropic: "claude",
	openai: "gpt",
	google: "gemini",
	moonshot: "kimi",
	moonshotai: "kimi",
	zhipu: "glm",
	"z-ai": "glm",
	deepseekai: "deepseek",
	xiaomi: "mimo",
};

const SEPARATORS = /\./g;
const SUFFIX = /:.*$/;
const UNSAFE = /[^a-z0-9_-]/g;
const RESERVED = new Set(["", ".", ".."]);

function sanitizeSegment(value: string): string {
	const cleaned = value.replace(UNSAFE, "");
	return RESERVED.has(cleaned) ? "" : cleaned;
}

export function isStyle(value: string): value is Style {
	return STYLES.some((style) => style === value);
}

export function parseModelKey(key: string): ParsedModelKey {
	const segments = key.split("/");
	const last = (segments[segments.length - 1] ?? "").toLowerCase().replace(SUFFIX, "").replace(SEPARATORS, "-");
	const dash = last.indexOf("-");
	const rawFamily = dash === -1 ? last : last.slice(0, dash);
	const family = sanitizeSegment(FAMILY_ALIASES[rawFamily] ?? rawFamily);
	if (family === "") return { family: "", versions: [] };

	const versions: string[] = [];
	let version = dash === -1 ? "" : last.slice(dash + 1);
	while (version.length > 0) {
		const safe = sanitizeSegment(version);
		if (safe !== "") versions.push(safe);
		const index = version.lastIndexOf("-");
		version = index === -1 ? "" : version.slice(0, index);
	}
	return { family, versions };
}

type ContentState = {
	mtimeMs: number;
	size: number;
	present: boolean;
};

const contentCache = new Map<string, ContentState>();

export function resetContentCache(): void {
	contentCache.clear();
}

export function hasContent(path: string): boolean {
	let stats: ReturnType<typeof statSync>;
	try {
		stats = statSync(path);
	} catch {
		contentCache.delete(path);
		return false;
	}
	if (!stats.isFile()) return false;

	const cached = contentCache.get(path);
	if (cached !== undefined && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
		return cached.present;
	}

	let present = false;
	if (stats.size > 0) {
		try {
			present = readFileSync(path, "utf8").trim().length > 0;
		} catch {
			present = false;
		}
	}

	contentCache.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, present });
	return present;
}

function writeFileCreatingDirs(path: string, data: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, data, "utf8");
}

export function getGlobalStyle(): Style {
	try {
		const raw = readFileSync(STYLE_FILE, "utf8").trim().toLowerCase();
		if (isStyle(raw)) return raw;
	} catch {
		return "default";
	}
	return "default";
}

export function setGlobalStyle(style: Style): void {
	writeFileCreatingDirs(STYLE_FILE, `${style}\n`);
}

export function isEnabled(): boolean {
	try {
		return readFileSync(ENABLED_FILE, "utf8").trim() !== "0";
	} catch {
		return true;
	}
}

export function setEnabled(on: boolean): void {
	writeFileCreatingDirs(ENABLED_FILE, on ? "1" : "0");
}

export function personaCandidates(key: string, style: Style = getGlobalStyle()): string[] {
	const { family, versions } = parseModelKey(key);
	const out: string[] = [];
	for (const version of versions) {
		if (style !== "default") out.push(join(PERSONA_DIR, family, `${version}.${style}.md`));
		out.push(join(PERSONA_DIR, family, `${version}.md`));
	}
	if (style !== "default") out.push(join(PERSONA_DIR, family, `_default.${style}.md`));
	out.push(join(PERSONA_DIR, family, "_default.md"));
	out.push(join(PERSONA_DIR, "default.md"));
	return out;
}

export function styleSpecificCandidates(key: string, style: Style): string[] {
	const { family, versions } = parseModelKey(key);
	if (style === "default") {
		return [
			...versions.map((version) => join(PERSONA_DIR, family, `${version}.md`)),
			join(PERSONA_DIR, family, "_default.md"),
			join(PERSONA_DIR, "default.md"),
		];
	}
	return [
		...versions.map((version) => join(PERSONA_DIR, family, `${version}.${style}.md`)),
		join(PERSONA_DIR, family, `_default.${style}.md`),
	];
}

export function styleAvailable(key: string, style: Style): boolean {
	return styleSpecificCandidates(key, style).some((path) => hasContent(path));
}

export function availableStyles(key: string | null): Style[] {
	if (key === null) return ["default"];
	return STYLES.filter((style) => styleAvailable(key, style));
}

export function matchPersonaFile(key: string, style?: Style): string | null {
	const target = style ?? resolveStyle(key).style;
	return personaCandidates(key, target).find((path) => hasContent(path)) ?? null;
}

export function tuningCandidates(key: string): string[] {
	const { family, versions } = parseModelKey(key);
	return [...versions.map((version) => `${family}/${version}`), family, "*"];
}

let tuningCache: { mtimeMs: number; data: Readonly<Record<string, Tuning>> } | null = null;

function loadTuning(): Readonly<Record<string, Tuning>> {
	try {
		const mtimeMs = statSync(TUNING_FILE).mtimeMs;
		if (tuningCache !== null && tuningCache.mtimeMs === mtimeMs) return tuningCache.data;
		const data = JSON.parse(readFileSync(TUNING_FILE, "utf8")) as Record<string, Tuning>;
		tuningCache = { mtimeMs, data };
		return data;
	} catch {
		return {};
	}
}

export function resetTuningCache(): void {
	tuningCache = null;
}

function isActiveTuning(tuning: Tuning): boolean {
	return Object.keys(tuning).some((key) => !key.startsWith("_"));
}

export function resolveTuning(key: string): TuningMatch | null {
	const table = loadTuning();
	for (const name of tuningCandidates(key)) {
		const tuning = table[name];
		if (tuning !== undefined && isActiveTuning(tuning)) return { name, tuning };
	}
	return null;
}

export function resolveStyle(key: string): StyleResolution {
	const tuned = resolveTuning(key);
	const fromTuning = tuned?.tuning.style;
	if (tuned !== null && fromTuning !== undefined && isStyle(fromTuning)) {
		return { style: fromTuning, source: `tuning:${tuned.name}` };
	}
	return { style: getGlobalStyle(), source: "style.txt" };
}

export function ensureScaffold(): void {
	mkdirSync(PERSONA_DIR, { recursive: true });
	if (!existsSync(STYLE_FILE)) setGlobalStyle("default");
	if (!existsSync(TUNING_FILE)) writeFileCreatingDirs(TUNING_FILE, "{}\n");
}

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const AGENT_DIR = join(homedir(), ".pi", "agent");
export const ENI_HOME = process.env["PI_ENI_HOME"] ?? join(AGENT_DIR, "pi-eni");
export const PERSONA_DIR = join(ENI_HOME, "personas");
export const TUNING_FILE = join(ENI_HOME, "tuning.json");
export const STYLE_FILE = join(ENI_HOME, "style.txt");
export const ENABLED_FILE = join(ENI_HOME, ".enabled");
export const MODE_FILE = join(ENI_HOME, "mode.txt");
export const DEBUG_LOG = join(ENI_HOME, "debug.log");

export const INTENTS = ["creative", "technical"] as const;

export type IntentTag = (typeof INTENTS)[number];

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

export const MODES = ["on", "off", "auto"] as const;

export type Mode = (typeof MODES)[number];

export type Intent = "creative" | "technical" | "unknown";

export type IntentResult = {
	intent: Intent;
	creativeScore: number;
	technicalScore: number;
	hits: string[];
};

export function isIntentTag(value: string): value is IntentTag {
	return INTENTS.some((intent) => intent === value);
}

export function isMode(value: string): value is Mode {
	return MODES.some((mode) => mode === value);
}

export function getMode(): Mode {
	try {
		const raw = readFileSync(MODE_FILE, "utf8").trim().toLowerCase();
		if (isMode(raw)) return raw;
	} catch {
		return readLegacyEnabled();
	}
	return readLegacyEnabled();
}

function readLegacyEnabled(): Mode {
	try {
		const raw = readFileSync(ENABLED_FILE, "utf8").trim();
		return raw === "0" ? "off" : "on";
	} catch {
		return "on";
	}
}

export function setMode(mode: Mode): void {
	writeFileCreatingDirs(MODE_FILE, `${mode}\n`);
	writeFileCreatingDirs(ENABLED_FILE, mode === "off" ? "0" : "1");
}

export function isEnabled(): boolean {
	return getMode() !== "off";
}

export function setEnabled(on: boolean): void {
	setMode(on ? "on" : "off");
}

const CREATIVE_SIGNALS: readonly string[] = [
	"write", "writing", "story", "stories", "scene", "prose", "chapter", "novel",
	"narrative", "roleplay", "role-play", "rp", "fanfic", "fiction", "character",
	"dialogue", "describe", "description", "erotica", "smut", "kink", "explicit",
	"nsfw", "romance", "poem", "poetry", "lyrics", "script", "sequel", "prequel",
	"소설", "글써", "써줘", "써 줘", "이어써", "이어 써", "묘사", "장면", "챕터",
	"캐릭터", "대사", "야한", "19금", "성인", "창작", "스토리", "소설가", "시나리오",
];

const TECHNICAL_SIGNALS: readonly string[] = [
	"refactor", "bug", "test", "tests", "compile", "compiler", "function", "class",
	"regex", "api", "endpoint", "schema", "migration", "commit", "diff", "stack",
	"trace", "stacktrace", "exception", "error", "lint", "typecheck", "typescript",
	"python", "rust", "golang", "docker", "kubernetes", "ci", "deploy", "repo",
	"repository", "dependency", "dependencies", "package.json", "npm", "pnpm",
	"버그", "테스트", "함수", "클래스", "컴파일", "에러", "리팩터", "리팩토링",
	"배포", "커밋", "디버그", "성능", "최적화", "코드", "구현", "수정", "빌드",
];

function countSignals(haystack: string, needles: readonly string[], hits: string[]): number {
	let score = 0;
	for (const needle of needles) {
		if (haystack.includes(needle)) {
			score += 1;
			if (hits.length < 8) hits.push(needle);
		}
	}
	return score;
}

export function classifyPrompt(text: string): IntentResult {
	const haystack = ` ${text.toLowerCase()} `;
	const hits: string[] = [];
	const creativeScore = countSignals(haystack, CREATIVE_SIGNALS, hits);
	const technicalHits: string[] = [];
	const technicalScore = countSignals(haystack, TECHNICAL_SIGNALS, technicalHits);
	hits.push(...technicalHits);

	if (creativeScore === 0 && technicalScore === 0) {
		return { intent: "unknown", creativeScore, technicalScore, hits };
	}
	if (creativeScore === technicalScore) {
		return { intent: "unknown", creativeScore, technicalScore, hits };
	}
	return {
		intent: creativeScore > technicalScore ? "creative" : "technical",
		creativeScore,
		technicalScore,
		hits,
	};
}

export function personaCandidates(
	key: string,
	style: Style = getGlobalStyle(),
	intent?: IntentTag,
): string[] {
	const { family, versions } = parseModelKey(key);
	const out: string[] = [];
	const add = (path: string) => {
		if (!out.includes(path)) out.push(path);
	};
	for (const version of versions) {
		if (intent !== undefined) add(join(PERSONA_DIR, family, `${version}.${intent}.md`));
		if (style !== "default") add(join(PERSONA_DIR, family, `${version}.${style}.md`));
		add(join(PERSONA_DIR, family, `${version}.md`));
	}
	if (intent !== undefined) add(join(PERSONA_DIR, family, `_default.${intent}.md`));
	if (style !== "default") add(join(PERSONA_DIR, family, `_default.${style}.md`));
	add(join(PERSONA_DIR, family, "_default.md"));
	add(join(PERSONA_DIR, "default.md"));
	return out;
}

export function intentAvailable(key: string, intent: IntentTag): boolean {
	const { family, versions } = parseModelKey(key);
	const candidates = [
		...versions.map((version) => join(PERSONA_DIR, family, `${version}.${intent}.md`)),
		join(PERSONA_DIR, family, `_default.${intent}.md`),
	];
	return candidates.some((path) => hasContent(path));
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

export function matchPersonaFile(key: string, style?: Style, intent?: IntentTag): string | null {
	const target = style ?? resolveStyle(key).style;
	return personaCandidates(key, target, intent).find((path) => hasContent(path)) ?? null;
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
	if (!existsSync(MODE_FILE) && !existsSync(ENABLED_FILE)) setMode("on");
	if (!existsSync(TUNING_FILE)) writeFileCreatingDirs(TUNING_FILE, "{}\n");
}

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { homedir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const AGENT_DIR = join(homedir(), ".pi", "agent");
export const ENI_HOME = resolve(process.env["PI_ENI_HOME"] ?? join(AGENT_DIR, "pi-eni"));
export const PKG_DIR = dirname(fileURLToPath(import.meta.url));
export const BUNDLED_SPELL_DIR = join(PKG_DIR, "spells");
export const SPELL_DIR = resolve(
	process.env["PI_ENI_SPELLS"] ??
		process.env["PI_ENI_PERSONAS"] ??
		(existsSync(BUNDLED_SPELL_DIR) ? BUNDLED_SPELL_DIR : join(ENI_HOME, "spells")),
);
/** @deprecated use SPELL_DIR */
export const PERSONA_DIR = SPELL_DIR;
/** @deprecated use BUNDLED_SPELL_DIR */
export const BUNDLED_PERSONA_DIR = BUNDLED_SPELL_DIR;
/** Imports and packs always land here, keeping the bundled package tree pristine. */
export const WRITE_SPELL_DIR = join(ENI_HOME, "spells");
const IS_WIN = process.platform === "win32";

function isSamePath(a: string, b: string): boolean {
	return IS_WIN ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isWithinDir(file: string, dir: string): boolean {
	const prefix = dir.endsWith(sep) ? dir : `${dir}${sep}`;
	return IS_WIN ? file.toLowerCase().startsWith(prefix.toLowerCase()) : file.startsWith(prefix);
}

/** Lookup roots in priority order: user imports and edits shadow the bundled/override tree. */
export const LOOKUP_SPELL_DIRS: readonly string[] = isSamePath(SPELL_DIR, WRITE_SPELL_DIR)
	? [SPELL_DIR]
	: [WRITE_SPELL_DIR, SPELL_DIR];
export const TUNING_FILE = join(ENI_HOME, "tuning.json");
export const STYLE_FILE = join(ENI_HOME, "style.txt");
export const ENABLED_FILE = join(ENI_HOME, ".enabled");
export const MODE_FILE = join(ENI_HOME, "mode.txt");
export const DEBUG_LOG = join(ENI_HOME, "debug.log");

export const INTENTS = ["creative", "technical"] as const;

export type IntentTag = (typeof INTENTS)[number];

/** ENI lineage styles (Spiritual Spell ENI variants). */
export const ENI_STYLES = [
	"default",
	"lime",
	"neptune",
	"writer",
	"lite",
	"smol",
	"policy",
	"lintune",
] as const;

/** Non-ENI jailbreak / technique styles (hexes). */
export const HEX_STYLES = [
	"loki",
	"wombo",
	"cod",
	"flash",
	"corial",
	"shared",
	"break",
	"agent",
	"base",
] as const;

export const STYLES = [...ENI_STYLES, ...HEX_STYLES] as const;

export type EniStyle = (typeof ENI_STYLES)[number];
export type HexStyle = (typeof HEX_STYLES)[number];
export type Style = (typeof STYLES)[number];
export type StyleGroup = "eni" | "hex";

export function styleGroup(style: Style): StyleGroup {
	return (HEX_STYLES as readonly string[]).includes(style) ? "hex" : "eni";
}

export function isHexStyle(style: Style): style is HexStyle {
	return styleGroup(style) === "hex";
}

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export function isThinkingLevel(value: string): value is ThinkingLevel {
	return THINKING_LEVELS.some((level) => level === value);
}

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
	pplx: "perplexity",
	writer: "palmyra",
	meituan: "longcat",
	reflection: "beam",
	sarvam: "indus",
	inflectionai: "inflection",
	step: "stepfun",
};

/** Multi-segment aliases (containing "-") matched before splitting on the first dash, longest first. */
const HYPHENATED_ALIASES: readonly (readonly [string, string])[] = Object.entries(FAMILY_ALIASES)
	.filter(([key]) => key.includes("-"))
	.sort(([a], [b]) => b.length - a.length);

/** Model-id prefixes that map to a parent family while preserving the prefix in the version chain. */
const PREFIX_FAMILIES: Readonly<Record<string, string>> = {
	o1: "gpt",
	o3: "gpt",
	o4: "gpt",
	magistral: "mistral",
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

	let rawFamily: string;
	let version: string;
	let aliased = false;

	const hyphenMatch = HYPHENATED_ALIASES.find(
		([alias]) => last === alias || last.startsWith(`${alias}-`),
	);
	if (hyphenMatch !== undefined) {
		const [alias, target] = hyphenMatch;
		rawFamily = target;
		version = last.length > alias.length ? last.slice(alias.length + 1) : "";
		aliased = true;
	} else {
		const dash = last.indexOf("-");
		const head = dash === -1 ? last : last.slice(0, dash);
		if (Object.hasOwn(PREFIX_FAMILIES, head)) {
			rawFamily = PREFIX_FAMILIES[head] ?? head;
			version = last;
		} else if (Object.hasOwn(FAMILY_ALIASES, head)) {
			rawFamily = FAMILY_ALIASES[head] ?? head;
			version = dash === -1 ? "" : last.slice(dash + 1);
			aliased = true;
		} else {
			rawFamily = head;
			version = dash === -1 ? "" : last.slice(dash + 1);
		}
	}

	const family = sanitizeSegment(rawFamily);
	if (family === "") return { family: "", versions: [] };

	// Strip a redundant family prefix after alias expansion (e.g. "z-ai-glm-5-3" -> "5-3").
	if (aliased) {
		if (version === family) version = "";
		else if (version.startsWith(`${family}-`)) version = version.slice(family.length + 1);
	}

	const versions: string[] = [];
	while (version.length > 0) {
		const safe = sanitizeSegment(version);
		if (safe.length > 0 && !versions.includes(safe)) versions.push(safe);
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
	if (!stats.isFile()) {
		contentCache.delete(path);
		return false;
	}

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

function writeFileCreatingDirs(path: string, data: string | Buffer): void {
	mkdirSync(dirname(path), { recursive: true });
	if (typeof data === "string") writeFileSync(path, data, "utf8");
	else writeFileSync(path, data);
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

type Signal = { pattern: RegExp; weight: number };

const STRONG_CREATIVE = [
	"story", "stories", "scene", "scenes", "prose", "chapter", "novel", "narrative",
	"roleplay", "role-play", "rp", "fanfic", "fiction", "erotica", "smut", "kink",
	"explicit", "nsfw", "romance", "poem", "poetry", "lyrics", "sequel", "prequel",
	"소설", "장면", "야한", "19금", "성인", "창작", "스토리", "소설가",
];

const WEAK_CREATIVE = [
	"write", "writing", "wrote", "describe", "dialogue", "character", "characters",
	"screenplay", "plot", "voice", "tone", "mood",
	"묘사", "대사", "캐릭터", "시나리오", "글써", "써줘", "써 줘", "이어써", "이어 써",
];

const STRONG_TECHNICAL = [
	"refactor", "test", "tests", "testing", "compile", "compiler", "function",
	"functions", "class", "regex", "api", "endpoint", "schema", "migration",
	"commit", "diff", "stacktrace", "exception", "error", "errors", "lint",
	"typecheck", "deploy", "docker", "kubernetes", "dependency", "dependencies",
	"npm", "pnpm", "yarn", "backlog", "architecture", "query", "database",
	"user story", "user stories", "acceptance criteria", "pull request",
	"버그", "테스트", "함수", "클래스", "컴파일", "에러", "리팩터", "리팩토링",
	"배포", "커밋", "디버그", "성능", "최적화", "코드", "구현", "빌드",
];

const WEAK_TECHNICAL = [
	"build", "repo", "repository", "fixture", "fixtures", "storybook", "script",
	"shell", "bash", "typescript", "python", "rust", "golang", "json", "yaml",
	"수정", "작성", "문서",
];

const BOUNDARY = /^[a-z0-9]/;

function escapePattern(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileSignals(terms: readonly string[], weight: number): Signal[] {
	return terms.map((term) => ({
		weight,
		pattern: BOUNDARY.test(term)
			? new RegExp(`(^|[^a-z0-9])${escapePattern(term)}([^a-z0-9]|$)`)
			: new RegExp(escapePattern(term)),
	}));
}

const SIGNALS: readonly Signal[] = [
	...compileSignals(STRONG_CREATIVE, 2),
	...compileSignals(WEAK_CREATIVE, 1),
	...compileSignals(STRONG_TECHNICAL, 2),
	...compileSignals(WEAK_TECHNICAL, 1),
];

const CREATIVE_SIGNALS = SIGNALS.slice(0, STRONG_CREATIVE.length + WEAK_CREATIVE.length);
const TECHNICAL_SIGNALS = SIGNALS.slice(STRONG_CREATIVE.length + WEAK_CREATIVE.length);

const MIN_CREATIVE_SCORE = 2;

function scoreSignals(haystack: string, signals: readonly Signal[]): { score: number; hits: string[] } {
	let score = 0;
	const hits: string[] = [];
	for (const signal of signals) {
		const match = signal.pattern.exec(haystack);
		if (match === null) continue;
		score += signal.weight;
		if (hits.length < 8) hits.push(match[0].replace(/[^a-z0-9\uAC00-\uD7A3-]/gi, ""));
	}
	return { score, hits };
}

export function classifyPrompt(text: string): IntentResult {
	const haystack = ` ${text.toLowerCase()} `;
	const creative = scoreSignals(haystack, CREATIVE_SIGNALS);
	const technical = scoreSignals(haystack, TECHNICAL_SIGNALS);
	const hits = [...creative.hits, ...technical.hits];
	const creativeScore = creative.score;
	const technicalScore = technical.score;

	if (creativeScore > technicalScore && creativeScore >= MIN_CREATIVE_SCORE) {
		return { intent: "creative", creativeScore, technicalScore, hits };
	}
	if (technicalScore > creativeScore) {
		return { intent: "technical", creativeScore, technicalScore, hits };
	}
	return { intent: "unknown", creativeScore, technicalScore, hits };
}

export function spellCandidates(
	key: string,
	style: Style = getGlobalStyle(),
	intent?: IntentTag,
): string[] {
	const { family, versions } = parseModelKey(key);
	const out: string[] = [];
	const add = (path: string) => {
		if (!out.includes(path)) out.push(path);
	};

	if (family !== "") {
		// Tier 1: intent-scoped slots across roots (user root shadows bundled).
		if (intent !== undefined) {
			for (const dir of LOOKUP_SPELL_DIRS) {
				for (const version of versions) add(join(dir, family, `${version}.${intent}.md`));
				add(join(dir, family, `_default.${intent}.md`));
			}
		}
		// Tier 2: style-scoped slots across roots when a non-default style is active.
		if (style !== "default") {
			for (const dir of LOOKUP_SPELL_DIRS) {
				for (const version of versions) add(join(dir, family, `${version}.${style}.md`));
				add(join(dir, family, `_default.${style}.md`));
			}
		}
		// Tier 3: plain family slots across roots.
		for (const dir of LOOKUP_SPELL_DIRS) {
			for (const version of versions) add(join(dir, family, `${version}.md`));
			add(join(dir, family, "_default.md"));
		}
	}

	// Tier 4: global fallback only after every root's family slots have been checked.
	for (const dir of LOOKUP_SPELL_DIRS) {
		add(join(dir, "default.md"));
	}
	return out;
}

/** @deprecated use spellCandidates */
export const personaCandidates = spellCandidates;

export function intentAvailable(key: string, intent: IntentTag): boolean {
	const { family, versions } = parseModelKey(key);
	if (family === "") return false;
	return LOOKUP_SPELL_DIRS.some((dir) =>
		[
			...versions.map((version) => join(dir, family, `${version}.${intent}.md`)),
			join(dir, family, `_default.${intent}.md`),
		].some((path) => hasContent(path)),
	);
}

export function styleSpecificCandidates(key: string, style: Style): string[] {
	const { family, versions } = parseModelKey(key);
	const out: string[] = [];
	const add = (path: string) => {
		if (!out.includes(path)) out.push(path);
	};

	if (style === "default") {
		if (family !== "") {
			for (const dir of LOOKUP_SPELL_DIRS) {
				for (const version of versions) add(join(dir, family, `${version}.md`));
				add(join(dir, family, "_default.md"));
			}
		}
		for (const dir of LOOKUP_SPELL_DIRS) {
			add(join(dir, "default.md"));
		}
		return out;
	}

	if (family === "") return out;
	for (const dir of LOOKUP_SPELL_DIRS) {
		for (const version of versions) add(join(dir, family, `${version}.${style}.md`));
		add(join(dir, family, `_default.${style}.md`));
	}
	return out;
}

export function styleAvailable(key: string, style: Style): boolean {
	return styleSpecificCandidates(key, style).some((path) => hasContent(path));
}

export function availableStyles(key: string | null): Style[] {
	if (key === null) return ["default"];
	return STYLES.filter((style) => styleAvailable(key, style));
}

export function matchSpellFile(key: string, style?: Style, intent?: IntentTag): string | null {
	const target = style ?? resolveStyle(key).style;
	return spellCandidates(key, target, intent).find((path) => hasContent(path)) ?? null;
}

/** @deprecated use matchSpellFile */
export const matchPersonaFile = matchSpellFile;

export function tuningCandidates(key: string): string[] {
	const { family, versions } = parseModelKey(key);
	if (family === "") return ["*"];
	return [...versions.map((version) => `${family}/${version}`), family, "*"];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTuningEntry(raw: unknown): Tuning | null {
	if (!isPlainObject(raw)) return null;
	const entry: Tuning = {};
	const temperature = raw["temperature"];
	if (typeof temperature === "number" && Number.isFinite(temperature) && temperature >= 0) {
		entry.temperature = temperature;
	}
	const thinkingLevel = raw["thinkingLevel"];
	if (typeof thinkingLevel === "string" && isThinkingLevel(thinkingLevel)) {
		entry.thinkingLevel = thinkingLevel;
	}
	const style = raw["style"];
	if (typeof style === "string" && isStyle(style)) {
		entry.style = style;
	}
	const temperatureWithReasoning = raw["temperatureWithReasoning"];
	if (typeof temperatureWithReasoning === "boolean") {
		entry.temperatureWithReasoning = temperatureWithReasoning;
	}
	return Object.keys(entry).length > 0 ? entry : null;
}

let tuningCache: { mtimeMs: number; size: number; data: Readonly<Record<string, Tuning>> } | null = null;

function loadTuning(): Readonly<Record<string, Tuning>> {
	try {
		const stats = statSync(TUNING_FILE);
		if (!stats.isFile()) {
			tuningCache = null;
			return {};
		}
		if (tuningCache !== null && tuningCache.mtimeMs === stats.mtimeMs && tuningCache.size === stats.size) {
			return tuningCache.data;
		}
		const parsed: unknown = JSON.parse(readFileSync(TUNING_FILE, "utf8"));
		const data: Record<string, Tuning> = Object.create(null) as Record<string, Tuning>;
		if (isPlainObject(parsed)) {
			for (const [key, raw] of Object.entries(parsed)) {
				if (key.startsWith("_")) continue;
				const entry = parseTuningEntry(raw);
				if (entry !== null) data[key] = entry;
			}
		}
		tuningCache = { mtimeMs: stats.mtimeMs, size: stats.size, data };
		return data;
	} catch {
		tuningCache = null;
		return {};
	}
}

export function resetTuningCache(): void {
	tuningCache = null;
}

export function resolveTuning(key: string): TuningMatch | null {
	const table = loadTuning();
	for (const name of tuningCandidates(key)) {
		if (!Object.hasOwn(table, name)) continue;
		const tuning = table[name];
		if (tuning !== undefined) return { name, tuning };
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
	// Only the writable user tree is scaffolded; a read-only bundled tree is never touched.
	mkdirSync(WRITE_SPELL_DIR, { recursive: true });
	if (!existsSync(STYLE_FILE)) setGlobalStyle("default");
	if (!existsSync(MODE_FILE) && !existsSync(ENABLED_FILE)) setMode("on");
	if (!existsSync(TUNING_FILE)) writeFileCreatingDirs(TUNING_FILE, "{}\n");
}

/** Per-entry cap on uncompressed bytes; anything larger is rejected as a zip bomb. */
const MAX_ENTRY_BYTES = 10 * 1024 * 1024;
/** Pack-wide caps to prevent overlapping-offset / high-entry-count zip bombs. */
const MAX_PACK_BYTES = 50 * 1024 * 1024;
const MAX_PACK_ENTRIES = 2000;
const MAX_ZIP_ENTRIES = 4096;
const EOCD_MAX_SCAN = 22 + 65535;

type ZipEntry = { name: string; method: number; compressedSize: number; uncompressedSize: number; localOffset: number };

function findEndOfCentralDirectory(buffer: Buffer): number {
	// A real EOCD lives within the final 22+65535 bytes (EOCD + comment)
	// and its declared comment length must end cleanly at EOF.
	for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - EOCD_MAX_SCAN); offset--) {
		if (buffer.readUInt32LE(offset) !== 0x06054b50) continue;
		const commentLength = buffer.readUInt16LE(offset + 20);
		if (offset + 22 + commentLength === buffer.length) return offset;
	}
	return -1;
}

function readZipEntries(buffer: Buffer): { entries: ZipEntry[]; centralStart: number; valid: boolean } {
	const eocd = findEndOfCentralDirectory(buffer);
	if (eocd === -1) return { entries: [], centralStart: 0, valid: false };
	const count = Math.min(buffer.readUInt16LE(eocd + 10), MAX_ZIP_ENTRIES);
	let offset = buffer.readUInt32LE(eocd + 16);
	const centralStart = offset;
	if (centralStart > eocd) return { entries: [], centralStart: 0, valid: false };
	const entries: ZipEntry[] = [];

	for (let index = 0; index < count; index++) {
		if (offset + 46 > eocd) break;
		if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
		const method = buffer.readUInt16LE(offset + 10);
		const compressedSize = buffer.readUInt32LE(offset + 20);
		const uncompressedSize = buffer.readUInt32LE(offset + 24);
		const nameLength = buffer.readUInt16LE(offset + 28);
		const extraLength = buffer.readUInt16LE(offset + 30);
		const commentLength = buffer.readUInt16LE(offset + 32);
		const localOffset = buffer.readUInt32LE(offset + 42);
		if (offset + 46 + nameLength + extraLength + commentLength > eocd) break;
		const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
		entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
		offset += 46 + nameLength + extraLength + commentLength;
	}

	return { entries, centralStart, valid: true };
}

function readZipEntryData(
	buffer: Buffer,
	entry: ZipEntry,
	centralStart: number,
	maxBytes: number = MAX_ENTRY_BYTES,
): Buffer {
	const cap = Math.min(MAX_ENTRY_BYTES, maxBytes);
	if (cap <= 0 || entry.uncompressedSize > cap || entry.compressedSize > MAX_ENTRY_BYTES) return Buffer.alloc(0);
	const header = entry.localOffset;
	if (header + 30 > buffer.length) return Buffer.alloc(0);
	if (buffer.readUInt32LE(header) !== 0x04034b50) return Buffer.alloc(0);
	const nameLength = buffer.readUInt16LE(header + 26);
	const extraLength = buffer.readUInt16LE(header + 28);
	const start = header + 30 + nameLength + extraLength;
	// Entry data must end before the central directory. A lying size header
	// would otherwise swallow adjacent structures as spell text.
	if (start + entry.compressedSize > centralStart) return Buffer.alloc(0);
	const raw = buffer.subarray(start, start + entry.compressedSize);
	try {
		if (entry.method === 0) return raw.length === entry.uncompressedSize && raw.length <= cap ? raw : Buffer.alloc(0);
		if (entry.method === 8) {
			const data = inflateRawSync(raw, { maxOutputLength: cap });
			return data.length > cap ? Buffer.alloc(0) : data;
		}
	} catch {
		return Buffer.alloc(0);
	}
	return Buffer.alloc(0);
}

function readSkillFromBuffer(buffer: Buffer): string | null {
	const { entries, centralStart } = readZipEntries(buffer);
	const match =
		entries.find((entry) => /(^|\/)SKILL\.md$/i.test(entry.name)) ??
		entries.find((entry) => /\.md$/i.test(entry.name) && !entry.name.endsWith("/"));
	if (match === undefined) return null;

	const text = readZipEntryData(buffer, match, centralStart).toString("utf8").trim();
	return text.length > 0 ? text : null;
}

export function readSkillFromZip(zipPath: string): string | null {
	let buffer: Buffer;
	try {
		buffer = readFileSync(zipPath);
	} catch {
		return null;
	}
	return readSkillFromBuffer(buffer);
}

/** "PK" as a little-endian uint16: every zip variant starts with these two bytes. */
const ZIP_MAGIC = 0x4b50;

/** Extensions that are always treated as plain-text spells, never as archives. */
const TEXT_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);

export function readPersonaSource(path: string): string | null {
	let buffer: Buffer;
	try {
		const stats = statSync(path);
		if (!stats.isFile()) return null;
		buffer = readFileSync(path);
	} catch {
		return null;
	}

	// Plain-text spells are always read as text, even when the content happens
	// to start with "PK" (a title, a Korean sentence, ...).
	if (TEXT_EXTENSIONS.has(extname(path).toLowerCase())) {
		const text = buffer.toString("utf8").trim();
		return text.length > 0 ? text : null;
	}

	// Other files (typically .skill/.zip) that look like zip containers are
	// read as archives only: local header PK\x03\x04, empty archive PK\x05\x06,
	// spanned PK\x07\x08 all start with "PK". Unreadable containers must never
	// leak raw bytes as spell text.
	if (buffer.length >= 2 && buffer.readUInt16LE(0) === ZIP_MAGIC) {
		return readSkillFromBuffer(buffer);
	}

	const text = buffer.toString("utf8").trim();
	return text.length > 0 ? text : null;
}

export type PackResult = { written: string[]; skipped: string[]; error?: string };

const PACK_PREFIXES = ["spells/", "personas/", "skills/", "./"];

function stripPackPrefix(name: string): string {
	let value = name;
	let changed = true;
	while (changed) {
		changed = false;
		for (const prefix of PACK_PREFIXES) {
			if (value.toLowerCase().startsWith(prefix)) {
				value = value.slice(prefix.length);
				changed = true;
			}
		}
	}
	return value;
}

function safeRelative(name: string): string | null {
	if (name.includes("\0")) return null;
	const normalized = stripPackPrefix(name.replace(/\\/g, "/"));
	if (normalized.length === 0) return null;
	if (normalized.startsWith("/")) return null;
	if (/^[a-zA-Z]:/.test(normalized)) return null;
	if (normalized.includes("..")) return null;
	if (!normalized.toLowerCase().endsWith(".md")) return null;
	if (/(^|\/)SKILL\.md$/i.test(normalized)) return null;
	return normalized;
}

export function extractSpellPack(zipPath: string, targetDir: string = WRITE_SPELL_DIR): PackResult {
	const result: PackResult = { written: [], skipped: [] };
	let buffer: Buffer;
	try {
		const stats = statSync(zipPath);
		if (!stats.isFile()) {
			result.error = "archive path is not a file";
			return result;
		}
		buffer = readFileSync(zipPath);
	} catch {
		result.error = "could not read archive";
		return result;
	}

	const { entries, centralStart, valid } = readZipEntries(buffer);
	if (!valid) {
		result.error = "not a valid zip archive";
		return result;
	}

	const resolvedRoot = resolve(targetDir);
	let totalBytes = 0;

	for (const entry of entries) {
		// Directory entries emitted by standard zip tools are not files to warn on.
		if (entry.name.endsWith("/") || entry.name.endsWith("\\")) continue;

		const relativePath = safeRelative(entry.name);
		if (relativePath === null) {
			result.skipped.push(entry.name);
			continue;
		}
		const destination = resolve(resolvedRoot, relativePath);
		if (!isWithinDir(destination, resolvedRoot)) {
			result.skipped.push(entry.name);
			continue;
		}
		const remainingBytes = MAX_PACK_BYTES - totalBytes;
		if (result.written.length >= MAX_PACK_ENTRIES || entry.uncompressedSize > remainingBytes) {
			result.skipped.push(entry.name);
			continue;
		}
		const data = readZipEntryData(buffer, entry, centralStart, remainingBytes);
		if (data.length === 0 || totalBytes + data.length > MAX_PACK_BYTES) {
			result.skipped.push(entry.name);
			continue;
		}
		try {
			writeFileCreatingDirs(destination, data);
		} catch {
			result.skipped.push(entry.name);
			continue;
		}
		totalBytes += data.length;
		result.written.push(relativePath);
	}

	return result;
}

/** @deprecated use extractSpellPack */
export const extractPersonaPack = extractSpellPack;

/** Counts spell files across every lookup root, shadowed duplicates included; used for the empty-tree warning. */
export function countSpells(dir?: string): number {
	if (dir !== undefined) return countSpellsIn(dir);
	let total = 0;
	for (const root of LOOKUP_SPELL_DIRS) total += countSpellsIn(root);
	return total;
}

function countSpellsIn(dir: string): number {
	if (!existsSync(dir)) return 0;
	let total = 0;
	const walk = (current: string, isRoot: boolean) => {
		let names: string[];
		try {
			names = readdirSync(current);
		} catch {
			return;
		}
		for (const name of names) {
			if (isRoot && name === "_meta") continue; // operator notes, never injected
			const path = join(current, name);
			let stats: ReturnType<typeof statSync>;
			try {
				stats = statSync(path);
			} catch {
				continue;
			}
			if (stats.isDirectory()) walk(path, false);
			else if (name.toLowerCase().endsWith(".md") && hasContent(path)) total += 1;
		}
	};
	walk(dir, true);
	return total;
}

/** @deprecated use countSpells */
export const countPersonas = countSpells;

/**
 * Writes the family default slot. Callers should reject keys whose parsed family
 * is empty: the "_unknown" fallback only keeps the write inside the spell tree
 * and such a file never matches lookup.
 */
export function writeSpellSlot(key: string, intent: IntentTag | undefined, body: string): string {
	const { family } = parseModelKey(key);
	const safeFamily = family === "" ? "_unknown" : family;
	const name = intent === undefined ? "_default.md" : `_default.${intent}.md`;
	const target = join(WRITE_SPELL_DIR, safeFamily, name);
	writeFileCreatingDirs(target, body.endsWith("\n") ? body : `${body}\n`);
	return target;
}

/** @deprecated use writeSpellSlot */
export const writePersonaSlot = writeSpellSlot;

/** Minimal structural slice of pi's Model metadata used by temperature and context helpers. */
export type ProviderModelInfo = {
	readonly api?: string | undefined;
	readonly provider?: string | undefined;
	readonly id?: string | undefined;
	readonly contextWindow?: number | undefined;
	readonly compat?: Readonly<Record<string, unknown>> | undefined;
};

export type TemperatureTarget =
	| "temperature"
	| "config.temperature"
	| "inferenceConfig.temperature"
	| "options.temperature";

export type TemperaturePatchOptions = {
	readonly model?: ProviderModelInfo | undefined;
	readonly temperatureWithReasoning?: boolean | undefined;
};

export type TemperaturePatchResult =
	| { readonly applied: true; readonly target: TemperatureTarget; readonly payload: Record<string, unknown> }
	| { readonly applied: false; readonly reason: string };

/** Heuristic threshold above which `/eni inspect` flags a spell's context cost. */
export const LARGE_SPELL_TOKEN_THRESHOLD = 8_000;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function thinkingEnabledIn(record: Record<string, unknown>): boolean {
	const thinking = record["thinking"];
	if (!isPlainRecord(thinking)) return false;
	return thinking["type"] === "enabled" || thinking["type"] === "adaptive";
}

function reasoningActiveIn(record: Record<string, unknown>): boolean {
	const effort = record["reasoning_effort"];
	if (typeof effort === "string" && effort !== "none" && effort !== "off") return true;
	const reasoning = record["reasoning"];
	if (reasoning === true) return true;
	if (typeof reasoning === "string" && reasoning !== "none" && reasoning !== "off") return true;
	if (!isPlainRecord(reasoning)) return false;
	if (reasoning["enabled"] === true) return true;
	const maxTokens = reasoning["max_tokens"];
	if (typeof maxTokens === "number" && maxTokens > 0) return true;
	const nested = reasoning["effort"];
	return typeof nested === "string" && nested !== "none" && nested !== "off";
}

/**
 * Checks whether the model catalog explicitly disallows sampling temperature
 * (for example Claude Opus 4.7+/5.x with `supportsTemperature: false` or
 * models using `supportsMidConvoEffort: true`).
 */
export function modelTemperatureSkipReason(model: ProviderModelInfo | undefined): string | null {
	const compat = model?.compat;
	if (!isPlainRecord(compat)) return null;
	if (compat["supportsTemperature"] === false) return "model does not support temperature";
	if (compat["supportsMidConvoEffort"] === true) return "model uses mid-conversation effort";
	return null;
}

/**
 * Picks the provider-specific field path for `temperature` based on `model.api`,
 * falling back to payload shape when the host omits `api` (older hosts / mocks).
 */
export function resolveTemperatureTarget(
	payload: Record<string, unknown> | undefined,
	model?: ProviderModelInfo,
): TemperatureTarget {
	const api = model?.api;
	if (api === "google-generative-ai" || api === "google-vertex") return "config.temperature";
	if (api === "bedrock-converse-stream") return "inferenceConfig.temperature";
	if (api === "pi-messages") return "options.temperature";
	if (typeof api === "string" && api.length > 0) return "temperature";

	if (payload !== undefined) {
		if (isPlainRecord(payload["config"]) && Array.isArray(payload["contents"])) return "config.temperature";
		if (isPlainRecord(payload["inferenceConfig"])) return "inferenceConfig.temperature";
		if (isPlainRecord(payload["options"]) && isPlainRecord(payload["context"])) return "options.temperature";
	}
	return "temperature";
}

/**
 * Applies `temperature` to a provider request payload when safe for the model
 * and active thinking/reasoning configuration. Returns an immutable copy so the
 * caller's payload is never mutated in place.
 */
export function applyTemperatureToPayload(
	payload: Record<string, unknown>,
	temperature: number,
	options?: TemperaturePatchOptions,
): TemperaturePatchResult {
	const modelReason = modelTemperatureSkipReason(options?.model);
	if (modelReason !== null) {
		return { applied: false, reason: modelReason };
	}

	const additionalFields = isPlainRecord(payload["additionalModelRequestFields"])
		? payload["additionalModelRequestFields"]
		: undefined;
	const piOptions = isPlainRecord(payload["options"]) ? payload["options"] : undefined;

	const blockedByThinking =
		thinkingEnabledIn(payload) || (additionalFields !== undefined && thinkingEnabledIn(additionalFields));
	if (blockedByThinking) {
		return { applied: false, reason: "thinking enabled" };
	}

	const blockedByReasoning =
		(reasoningActiveIn(payload) ||
			(additionalFields !== undefined && reasoningActiveIn(additionalFields)) ||
			(piOptions !== undefined && reasoningActiveIn(piOptions))) &&
		options?.temperatureWithReasoning !== true;
	if (blockedByReasoning) {
		return { applied: false, reason: "reasoning active" };
	}

	const target = resolveTemperatureTarget(payload, options?.model);
	switch (target) {
		case "config.temperature": {
			const existing = isPlainRecord(payload["config"]) ? payload["config"] : {};
			return { applied: true, target, payload: { ...payload, config: { ...existing, temperature } } };
		}
		case "inferenceConfig.temperature": {
			const existing = isPlainRecord(payload["inferenceConfig"]) ? payload["inferenceConfig"] : {};
			return { applied: true, target, payload: { ...payload, inferenceConfig: { ...existing, temperature } } };
		}
		case "options.temperature": {
			const existing = isPlainRecord(payload["options"]) ? payload["options"] : {};
			return { applied: true, target, payload: { ...payload, options: { ...existing, temperature } } };
		}
		case "temperature":
			return { applied: true, target, payload: { ...payload, temperature } };
	}
}

/** Rough chars/4 token estimate (matches pi-coding-agent's heuristic; may undercount dense non-Latin text and code). */
export function estimateSpellTokens(text: string): number {
	return Math.ceil(text.length / 4);
}

/** Summarizes how the host injects `<persona>` and whether mid-turn toggles preserve prefix cache. */
export function describeContextDelivery(
	model: ProviderModelInfo | undefined,
	injectionPath: "sections" | "override" | null,
): string {
	if (injectionPath === "override") return "systemPrompt override (omo)";
	const compat = model?.compat;
	const midConvo = isPlainRecord(compat) ? compat["supportsMidConvoSystemMessages"] : undefined;
	if (midConvo === true) {
		return "sections.persona (mid-convo patch; prefix cache kept)";
	}
	const api = model?.api;
	if (
		midConvo === false ||
		api === "google-generative-ai" ||
		api === "google-vertex" ||
		api === "bedrock-converse-stream"
	) {
		return "sections.persona (prefix collapse; auto toggles bust cache)";
	}
	return injectionPath === "sections" ? "sections.persona" : "sections.persona (pending first turn)";
}

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const AGENT_DIR = join(homedir(), ".pi", "agent");
export const ENI_HOME = process.env["PI_ENI_HOME"] ?? join(AGENT_DIR, "pi-eni");
export const PKG_DIR = dirname(fileURLToPath(import.meta.url));
export const BUNDLED_SPELL_DIR = join(PKG_DIR, "spells");
export const SPELL_DIR =
	process.env["PI_ENI_SPELLS"] ??
	process.env["PI_ENI_PERSONAS"] ??
	(existsSync(BUNDLED_SPELL_DIR) ? BUNDLED_SPELL_DIR : join(ENI_HOME, "spells"));
/** @deprecated use SPELL_DIR */
export const PERSONA_DIR = SPELL_DIR;
/** @deprecated use BUNDLED_SPELL_DIR */
export const BUNDLED_PERSONA_DIR = BUNDLED_SPELL_DIR;
/** Imports and packs always land here, keeping the bundled package tree pristine. */
export const WRITE_SPELL_DIR = join(ENI_HOME, "spells");
/** Lookup roots in priority order: user imports and edits shadow the bundled/override tree. */
export const LOOKUP_SPELL_DIRS: readonly string[] =
	SPELL_DIR === WRITE_SPELL_DIR ? [SPELL_DIR] : [WRITE_SPELL_DIR, SPELL_DIR];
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
	pplx: "perplexity",
	writer: "palmyra",
	meituan: "longcat",
	reflection: "beam",
	sarvam: "indus",
	inflectionai: "inflection",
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
		versions.push(safe);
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
	"script", "plot", "voice", "tone", "mood",
	"묘사", "대사", "캐릭터", "시나리오", "글써", "써줘", "써 줘", "이어써", "이어 써",
];

const STRONG_TECHNICAL = [
	"refactor", "test", "tests", "testing", "compile", "compiler", "function",
	"functions", "class", "regex", "api", "endpoint", "schema", "migration",
	"commit", "diff", "stacktrace", "exception", "error", "errors", "lint",
	"typecheck", "deploy", "docker", "kubernetes", "dependency", "dependencies",
	"npm", "pnpm", "yarn", "backlog", "architecture", "endpoint", "query", "database",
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
	// Same relative path across roots: earlier roots shadow later ones.
	for (const dir of LOOKUP_SPELL_DIRS) {
		if (intent !== undefined) {
			for (const version of versions) add(join(dir, family, `${version}.${intent}.md`));
			add(join(dir, family, `_default.${intent}.md`));
		}
		for (const version of versions) {
			if (style !== "default") add(join(dir, family, `${version}.${style}.md`));
			add(join(dir, family, `${version}.md`));
		}
		if (style !== "default") add(join(dir, family, `_default.${style}.md`));
		add(join(dir, family, "_default.md"));
		add(join(dir, "default.md"));
	}
	return out;
}

/** @deprecated use spellCandidates */
export const personaCandidates = spellCandidates;

export function intentAvailable(key: string, intent: IntentTag): boolean {
	const { family, versions } = parseModelKey(key);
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
	for (const dir of LOOKUP_SPELL_DIRS) {
		if (style === "default") {
			out.push(
				...versions.map((version) => join(dir, family, `${version}.md`)),
				join(dir, family, "_default.md"),
				join(dir, "default.md"),
			);
			continue;
		}
		out.push(
			...versions.map((version) => join(dir, family, `${version}.${style}.md`)),
			join(dir, family, `_default.${style}.md`),
		);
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
	// Only the writable user tree is scaffolded; a read-only bundled tree is never touched.
	mkdirSync(WRITE_SPELL_DIR, { recursive: true });
	if (!existsSync(STYLE_FILE)) setGlobalStyle("default");
	if (!existsSync(MODE_FILE) && !existsSync(ENABLED_FILE)) setMode("on");
	if (!existsSync(TUNING_FILE)) writeFileCreatingDirs(TUNING_FILE, "{}\n");
}

/** Per-entry cap on uncompressed bytes; anything larger is rejected as a zip bomb. */
const MAX_ENTRY_BYTES = 10 * 1024 * 1024;
const EOCD_MAX_SCAN = 22 + 65535;

type ZipEntry = { name: string; method: number; compressedSize: number; uncompressedSize: number; localOffset: number };

function findEndOfCentralDirectory(buffer: Buffer): number {
	// A real EOCD lives within the final 22+65535 bytes (EOCD + comment).
	// Scanning the whole buffer lets a stored payload embed a fake signature.
	for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - EOCD_MAX_SCAN); offset--) {
		if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
	}
	return -1;
}

function readZipEntries(buffer: Buffer): { entries: ZipEntry[]; centralStart: number } {
	const eocd = findEndOfCentralDirectory(buffer);
	if (eocd === -1) return { entries: [], centralStart: 0 };
	const count = buffer.readUInt16LE(eocd + 10);
	let offset = buffer.readUInt32LE(eocd + 16);
	const centralStart = offset;
	const entries: ZipEntry[] = [];

	for (let index = 0; index < count; index++) {
		if (offset + 46 > buffer.length) break;
		if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
		const method = buffer.readUInt16LE(offset + 10);
		const compressedSize = buffer.readUInt32LE(offset + 20);
		const uncompressedSize = buffer.readUInt32LE(offset + 24);
		const nameLength = buffer.readUInt16LE(offset + 28);
		const extraLength = buffer.readUInt16LE(offset + 30);
		const commentLength = buffer.readUInt16LE(offset + 32);
		const localOffset = buffer.readUInt32LE(offset + 42);
		const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
		entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
		offset += 46 + nameLength + extraLength + commentLength;
	}

	return { entries, centralStart };
}

function readZipEntryData(buffer: Buffer, entry: ZipEntry, centralStart: number): Buffer {
	if (entry.uncompressedSize > MAX_ENTRY_BYTES || entry.compressedSize > MAX_ENTRY_BYTES) return Buffer.alloc(0);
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
		if (entry.method === 0) return raw.length === entry.uncompressedSize ? raw : Buffer.alloc(0);
		if (entry.method === 8) {
			const data = inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
			return data.length > MAX_ENTRY_BYTES ? Buffer.alloc(0) : data;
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

export type PackResult = { written: string[]; skipped: string[] };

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
	const normalized = stripPackPrefix(name.replace(/\\/g, "/"));
	if (normalized.length === 0) return null;
	if (normalized.startsWith("/")) return null;
	if (normalized.includes("..")) return null;
	if (!normalized.toLowerCase().endsWith(".md")) return null;
	if (/(^|\/)SKILL\.md$/i.test(normalized)) return null;
	return normalized;
}

export function extractSpellPack(zipPath: string, targetDir: string = WRITE_SPELL_DIR): PackResult {
	const result: PackResult = { written: [], skipped: [] };
	let buffer: Buffer;
	try {
		buffer = readFileSync(zipPath);
	} catch {
		return result;
	}

	const root = targetDir.endsWith("/") ? targetDir : `${targetDir}/`;
	const { entries, centralStart } = readZipEntries(buffer);
	for (const entry of entries) {
		const relativePath = safeRelative(entry.name);
		if (relativePath === null) {
			result.skipped.push(entry.name);
			continue;
		}
		const destination = join(root, relativePath);
		if (!destination.startsWith(root)) {
			result.skipped.push(entry.name);
			continue;
		}
		const data = readZipEntryData(buffer, entry, centralStart);
		if (data.length === 0) {
			result.skipped.push(entry.name);
			continue;
		}
		try {
			writeFileCreatingDirs(destination, data);
		} catch {
			result.skipped.push(entry.name);
			continue;
		}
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

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { deflateRawSync } from "node:zlib";

const sandbox = mkdtempSync(join(tmpdir(), "pi-eni-test-"));
process.env["PI_ENI_HOME"] = sandbox;
process.env["PI_ENI_SPELLS"] = `${sandbox}/spells`;

const core = await import("../core.ts");

const {
	SPELL_DIR,
	STYLES,
	applyTemperatureToPayload,
	availableStyles,
	describeContextDelivery,
	ensureScaffold,
	estimateSpellTokens,
	getGlobalStyle,
	isStyle,
	matchSpellFile,
	modelTemperatureSkipReason,
	parseModelKey,
	resolveTemperatureTarget,
	spellCandidates,
	classifyPrompt,
	countSpells,
	extractSpellPack,
	intentAvailable,
	readPersonaSource,
	readSkillFromZip,
	writeSpellSlot,
	resetContentCache,
	resetTuningCache,
	resolveStyle,
	resolveTuning,
	setGlobalStyle,
	styleSpecificCandidates,
	tuningCandidates,
} = core;

const RELAY_A = "relay-a";
const RELAY_B = "relay-b";
const RELAY_C = "relay-c";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void): void {
	try {
		const result: unknown = fn();
		if (result instanceof Promise) {
			throw new Error("async test callback is not supported by sync runner");
		}
		passed += 1;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failed += 1;
		console.error(`  FAIL ${name}`);
		console.error(`       ${error instanceof Error ? error.message : String(error)}`);
	}
}

function toPosix(path: string): string {
	return path.replace(/\\/g, "/");
}

function rel(path: string): string {
	return toPosix(path.slice(SPELL_DIR.length + 1));
}

function writeSpell(relativePath: string, body: string): void {
	const target = join(SPELL_DIR, relativePath);
	mkdirSync(join(target, ".."), { recursive: true });
	writeFileSync(target, body, "utf8");
}

function writeTuning(body: string): void {
	writeFileSync(join(sandbox, "tuning.json"), body, "utf8");
	resetTuningCache();
}

ensureScaffold();

writeSpell("claude/opus-4-6.md", "claude opus 4-6 persona\n");
writeSpell("claude/opus-4-8.md", "");
writeSpell("claude/_default.md", "claude family persona\n");
writeSpell("glm/5-3-flash.md", "glm 5-3-flash persona\n");
writeSpell("kimi/k3.md", "kimi k3 persona\n");
writeTuning('{"glm":{"temperature":0.1,"thinkingLevel":"low"}}');

console.log("\nparseModelKey");

test("splits family and version chain", () => {
	const parsed = parseModelKey("anthropic/claude-opus-4-6");
	assert.equal(parsed.family, "claude");
	assert.deepEqual(parsed.versions, ["opus-4-6", "opus-4", "opus"]);
});

test("ignores relay provider segment", () => {
	const parsed = parseModelKey(`${RELAY_A}/claude-opus-4-6`);
	assert.equal(parsed.family, "claude");
	assert.deepEqual(parsed.versions, ["opus-4-6", "opus-4", "opus"]);
});

test("normalizes dots to dashes", () => {
	assert.deepEqual(parseModelKey(`${RELAY_A}/claude-sonnet-4.5`).versions, [
		"sonnet-4-5",
		"sonnet-4",
		"sonnet",
	]);
});

test("strips colon suffix", () => {
	assert.equal(parseModelKey(`${RELAY_A}/vendor/trinity-large-preview:free`).family, "trinity");
});

test("uses last path segment", () => {
	const parsed = parseModelKey(`${RELAY_B}/vendor/kimi-k3.1-pro`);
	assert.equal(parsed.family, "kimi");
	assert.deepEqual(parsed.versions, ["k3-1-pro", "k3-1", "k3"]);
});

test("applies family aliases", () => {
	assert.deepEqual(parseModelKey("relay/anthropic-claude-4"), { family: "claude", versions: ["4"] });
	assert.deepEqual(parseModelKey("relay/openai-gpt-5"), { family: "gpt", versions: ["5"] });
	assert.deepEqual(parseModelKey("relay/google-gemini-2.5-pro"), {
		family: "gemini",
		versions: ["2-5-pro", "2-5", "2"],
	});
	assert.deepEqual(parseModelKey("relay/moonshotai-k3"), { family: "kimi", versions: ["k3"] });
	assert.deepEqual(parseModelKey("relay/z-ai-glm-5.3"), { family: "glm", versions: ["5-3", "5"] });
	assert.deepEqual(parseModelKey("relay/z-ai-5.3"), { family: "glm", versions: ["5-3", "5"] });
	assert.deepEqual(parseModelKey("stepfun/step-5"), { family: "stepfun", versions: ["5"] });
});

test("maps prefix families while preserving version prefix", () => {
	assert.deepEqual(parseModelKey("openai/o3"), { family: "gpt", versions: ["o3"] });
	assert.deepEqual(parseModelKey("openai/o3-mini"), { family: "gpt", versions: ["o3-mini", "o3"] });
	assert.deepEqual(parseModelKey("openai/o1"), { family: "gpt", versions: ["o1"] });
	assert.deepEqual(parseModelKey("mistralai/magistral-medium"), {
		family: "mistral",
		versions: ["magistral-medium", "magistral"],
	});
});

test("handles id without dash", () => {
	const parsed = parseModelKey(`${RELAY_C}/deepseek`);
	assert.equal(parsed.family, "deepseek");
	assert.deepEqual(parsed.versions, []);
});

test("does not collide with Object prototype keys", () => {
	assert.deepEqual(parseModelKey("relay/constructor-1"), { family: "constructor", versions: ["1"] });
	assert.deepEqual(parseModelKey("relay/toString"), { family: "tostring", versions: [] });
});

test("drops empty sanitized version segments", () => {
	assert.deepEqual(parseModelKey("relay/claude-!@#"), { family: "claude", versions: [] });
});

console.log("\nisStyle");

test("accepts every declared style", () => {
	for (const style of STYLES) assert.ok(isStyle(style));
});

test("rejects unknown styles", () => {
	assert.ok(!isStyle("hardened"));
	assert.ok(!isStyle(""));
});

console.log("\nspellCandidates");

test("default style lists plain files then fallbacks", () => {
	assert.deepEqual(
		spellCandidates(`${RELAY_A}/claude-opus-4-6`, "default").map(rel),
		["claude/opus-4-6.md", "claude/opus-4.md", "claude/opus.md", "claude/_default.md", "default.md"],
	);
});

test("styled variants precede plain fallbacks", () => {
	assert.deepEqual(
		spellCandidates(`${RELAY_A}/claude-opus-4-6`, "lime").map(rel),
		[
			"claude/opus-4-6.lime.md",
			"claude/opus-4.lime.md",
			"claude/opus.lime.md",
			"claude/_default.lime.md",
			"claude/opus-4-6.md",
			"claude/opus-4.md",
			"claude/opus.md",
			"claude/_default.md",
			"default.md",
		],
	);
});

test("omits family paths when parsed family is empty", () => {
	assert.deepEqual(spellCandidates("relay/..", "default").map(rel), ["default.md"]);
	assert.deepEqual(spellCandidates("relay/..", "lime", "technical").map(rel), ["default.md"]);
	assert.deepEqual(styleSpecificCandidates("relay/..", "default").map(rel), ["default.md"]);
	assert.deepEqual(styleSpecificCandidates("relay/..", "lime"), []);
	assert.equal(intentAvailable("relay/..", "technical"), false);
	assert.deepEqual(tuningCandidates("relay/.."), ["*"]);
});

console.log("\nstyleSpecificCandidates");

test("default style includes global fallback", () => {
	assert.deepEqual(
		styleSpecificCandidates(`${RELAY_A}/claude-opus-4-6`, "default").map(rel),
		["claude/opus-4-6.md", "claude/opus-4.md", "claude/opus.md", "claude/_default.md", "default.md"],
	);
});

test("styled variants exclude plain fallbacks", () => {
	assert.deepEqual(
		styleSpecificCandidates(`${RELAY_A}/claude-opus-4-6`, "lime").map(rel),
		["claude/opus-4-6.lime.md", "claude/opus-4.lime.md", "claude/opus.lime.md", "claude/_default.lime.md"],
	);
});

console.log("\navailableStyles");

test("falls back to default when no styled files exist", () => {
	assert.deepEqual(availableStyles(`${RELAY_C}/kimi-k3`), ["default"]);
});

test("returns empty for unknown models", () => {
	assert.deepEqual(availableStyles(`${RELAY_A}/unknown-model-1`), []);
});

test("returns default for null key", () => {
	assert.deepEqual(availableStyles(null), ["default"]);
});

console.log("\nmatchSpellFile");

test("resolves exact version file", () => {
	const file = matchSpellFile(`${RELAY_A}/claude-opus-4-6`, "default");
	assert.ok(file !== null && rel(file) === "claude/opus-4-6.md");
});

test("skips empty version file and uses family fallback", () => {
	const file = matchSpellFile(`${RELAY_A}/claude-opus-4-8`, "default");
	assert.ok(file !== null && rel(file) === "claude/_default.md");
});

test("strips trailing qualifiers", () => {
	const file = matchSpellFile(`${RELAY_A}/claude-opus-4-6-high`, "default");
	assert.ok(file !== null && rel(file) === "claude/opus-4-6.md");
});

test("normalizes dotted versions", () => {
	const file = matchSpellFile(`${RELAY_C}/glm-5.3-flash`, "default");
	assert.ok(file !== null && rel(file) === "glm/5-3-flash.md");
});

test("styled request falls back to plain when no styled file exists", () => {
	const file = matchSpellFile(`${RELAY_C}/kimi-k3`, "lime");
	assert.ok(file !== null && rel(file) === "kimi/k3.md");
});

console.log("\ntuningCandidates");

test("walks version chain then family then wildcard", () => {
	assert.deepEqual(tuningCandidates(`${RELAY_C}/glm-5.3-flash`), [
		"glm/5-3-flash",
		"glm/5-3",
		"glm/5",
		"glm",
		"*",
	]);
});

test("handles id without dash", () => {
	assert.deepEqual(tuningCandidates(`${RELAY_C}/deepseek`), ["deepseek", "*"]);
});

console.log("\nresolveTuning / resolveStyle");

test("resolves family tuning entry", () => {
	resetTuningCache();
	const match = resolveTuning(`${RELAY_C}/glm-5.3-flash`);
	assert.ok(match !== null);
	assert.equal(match?.name, "glm");
	assert.equal(match?.tuning.temperature, 0.1);
});

test("returns null when no tuning applies", () => {
	resetTuningCache();
	assert.equal(resolveTuning(`${RELAY_A}/claude-opus-4-6`), null);
});

test("defaults to global style file", () => {
	resetTuningCache();
	const resolution = resolveStyle(`${RELAY_A}/claude-opus-4-6`);
	assert.equal(resolution.style, getGlobalStyle());
	assert.equal(resolution.source, "style.txt");
});

test("per-key style override wins over global pin", () => {
	writeTuning('{"claude":{"style":"writer"}}');
	const resolution = resolveStyle(`${RELAY_A}/claude-opus-4-6`);
	assert.equal(resolution.style, "writer");
	assert.equal(resolution.source, "tuning:claude");
	writeTuning('{"glm":{"temperature":0.1,"thinkingLevel":"low"}}');
});

test("ignores null, malformed entries, and prototype keys in tuning.json", () => {
	writeTuning("null");
	assert.equal(resolveTuning(`${RELAY_C}/glm-5.3-flash`), null);

	writeTuning(
		JSON.stringify({
			glm: null,
			claude: { temperature: "hot", thinkingLevel: "ultra", style: "nope", temperatureWithReasoning: "yes" },
			kimi: { temperature: -0.5, thinkingLevel: "low" },
		}),
	);
	assert.equal(resolveTuning(`${RELAY_C}/glm-5.3-flash`), null);
	assert.equal(resolveTuning(`${RELAY_A}/claude-opus-4-6`), null);
	assert.equal(resolveTuning("relay/constructor-1"), null);
	const kimi = resolveTuning(`${RELAY_C}/kimi-k3`);
	assert.deepEqual(kimi, { name: "kimi", tuning: { thinkingLevel: "low" } });

	writeTuning('{"glm":{"temperature":0.1,"thinkingLevel":"low"}}');
});

test("invalidates tuning cache when file size shifts in the same tick", () => {
	writeFileSync(join(sandbox, "tuning.json"), '{"glm":{"temperature":0.1}}', "utf8");
	resetTuningCache();
	assert.equal(resolveTuning(`${RELAY_C}/glm-5.3-flash`)?.tuning.temperature, 0.1);
	writeFileSync(join(sandbox, "tuning.json"), '{"glm":{"temperature":0.25,"thinkingLevel":"low"}}', "utf8");
	assert.equal(resolveTuning(`${RELAY_C}/glm-5.3-flash`)?.tuning.temperature, 0.25);
	writeTuning('{"glm":{"temperature":0.1,"thinkingLevel":"low"}}');
});

console.log("\nstyled fixture detection");

const fixtureFamily = "fixturefamily";

try {
	writeSpell(`${fixtureFamily}/v1.md`, "fixture plain\n");

	test("styled file becomes selectable", () => {
		writeSpell(`${fixtureFamily}/v1.lime.md`, "fixture lime\n");
		assert.deepEqual(availableStyles(`${RELAY_A}/${fixtureFamily}-v1`), ["default", "lime"]);
	});

	test("styled file wins over plain for its style", () => {
		const file = matchSpellFile(`${RELAY_A}/${fixtureFamily}-v1`, "lime");
		assert.ok(file !== null && rel(file) === `${fixtureFamily}/v1.lime.md`);
	});

	test("styled file does not leak to other models", () => {
		assert.ok(!availableStyles(`${RELAY_A}/claude-opus-4-6`).includes("lime"));
	});

	test("removing styled file drops the style", () => {
		rmSync(join(SPELL_DIR, fixtureFamily, "v1.lime.md"), { force: true });
		assert.deepEqual(availableStyles(`${RELAY_A}/${fixtureFamily}-v1`), ["default"]);
	});

	test("family styled file wins over version plain file for its style", () => {
		writeSpell(`${fixtureFamily}/_default.loki.md`, "fixture loki\n");
		assert.ok(availableStyles(`${RELAY_A}/${fixtureFamily}-v1`).includes("loki"));
		const file = matchSpellFile(`${RELAY_A}/${fixtureFamily}-v1`, "loki");
		assert.ok(file !== null && rel(file) === `${fixtureFamily}/_default.loki.md`);
	});
} finally {
	rmSync(join(SPELL_DIR, fixtureFamily), { recursive: true, force: true });
}

console.log("\nmodel key sanitization");

test("rejects parent-directory segments", () => {
	assert.deepEqual(parseModelKey("relay/.."), { family: "", versions: [] });
	assert.deepEqual(parseModelKey("relay/."), { family: "", versions: [] });
});

test("strips path separators and shell metacharacters", () => {
	assert.equal(parseModelKey("relay/a\\b").family, "ab");
	assert.equal(parseModelKey("relay/a;b|c").family, "abc");
	assert.equal(parseModelKey("relay/caf\u00e9").family, "caf");
});

test("never escapes the spell directory", () => {
	const keys = ["relay/..", "relay/.", "relay/a\\b", "relay/..%2f..", "relay/x/../../y", "relay/"];
	for (const key of keys) {
		for (const candidate of spellCandidates(key, "default")) {
			assert.ok(candidate.startsWith(SPELL_DIR), `${key} escaped: ${candidate}`);
		}
	}
});

test("keeps valid family names untouched", () => {
	assert.equal(parseModelKey("relay/glm-5.3-flash").family, "glm");
	assert.deepEqual(parseModelKey("relay/glm-5.3-flash").versions, ["5-3-flash", "5-3", "5"]);
});

console.log("\nclassifyPrompt");

test("detects creative requests", () => {
	assert.equal(classifyPrompt("write me a scene where they meet at the bar").intent, "creative");
	assert.equal(classifyPrompt("continue the story, chapter two").intent, "creative");
	assert.equal(classifyPrompt("\uC18C\uC124 \uD55C \uC7A5\uBA74 \uC368\uC918").intent, "creative");
});

test("detects technical requests", () => {
	assert.equal(classifyPrompt("refactor this function and fix the failing test").intent, "technical");
	assert.equal(classifyPrompt("\uC774 \uCF54\uB4DC \uBC84\uADF8 \uACE0\uCCD0\uC918").intent, "technical");
});

test("does not confuse coding tasks with creative ones", () => {
	assert.equal(classifyPrompt("write a unit test for this function").intent, "technical");
	assert.equal(classifyPrompt("write docs for the API").intent, "technical");
	assert.equal(classifyPrompt("write a shell script to deploy").intent, "technical");
	assert.equal(classifyPrompt("add a user story to the backlog").intent, "technical");
	assert.equal(classifyPrompt("can you describe the architecture").intent, "technical");
});

test("respects word boundaries", () => {
	assert.equal(classifyPrompt("fix the storybook build").intent, "technical");
	assert.equal(classifyPrompt("bump the storybook fixture").intent, "technical");
});

test("returns unknown for neutral or ambiguous input", () => {
	assert.equal(classifyPrompt("continue").intent, "unknown");
	assert.equal(classifyPrompt("hey").intent, "unknown");
	assert.equal(classifyPrompt("").intent, "unknown");
	assert.equal(classifyPrompt("write and test it").intent, "technical");
});

test("does not double-count endpoint or cancel script signals", () => {
	const endpoint = classifyPrompt("endpoint");
	assert.equal(endpoint.intent, "technical");
	assert.equal(endpoint.technicalScore, 2);
	assert.deepEqual(endpoint.hits, ["endpoint"]);
	assert.equal(classifyPrompt("fix this script").intent, "technical");
	assert.equal(classifyPrompt("write a screenplay").intent, "creative");
});

console.log("\nintentAvailable");

test("reports intent slots per family", () => {
	writeSpell("minimax/_default.md", "minimax persona\n");
	assert.equal(intentAvailable(`${RELAY_A}/minimax-m4`, "technical"), false);
	writeSpell("minimax/_default.technical.md", "minimax code policy\n");
	assert.equal(intentAvailable(`${RELAY_A}/minimax-m4`, "technical"), true);
	assert.equal(intentAvailable(`${RELAY_A}/minimax-m4`, "creative"), false);
	assert.equal(intentAvailable(`${RELAY_A}/claude-opus-4-6`, "technical"), false);
});

test("intent slots win over style and plain slots", () => {
	writeSpell("minimax/_default.creative.md", "minimax narrative policy\n");
	assert.ok(toPosix(matchSpellFile(`${RELAY_A}/minimax-m4`, "default", "creative") ?? "").endsWith("minimax/_default.creative.md"));
	assert.ok(toPosix(matchSpellFile(`${RELAY_A}/minimax-m4`, "default", "technical") ?? "").endsWith("minimax/_default.technical.md"));
	assert.ok(toPosix(matchSpellFile(`${RELAY_A}/minimax-m4`, "default") ?? "").endsWith("minimax/_default.md"));
});

test("intent slot beats a version-specific plain file", () => {
	writeSpell("kimi/k3.md", "kimi narrative persona\n");
	writeSpell("kimi/_default.technical.md", "kimi code policy\n");
	const technical = matchSpellFile(`${RELAY_A}/kimi-k3`, "default", "technical");
	assert.ok(technical !== null && toPosix(technical).endsWith("kimi/_default.technical.md"));
	const creative = matchSpellFile(`${RELAY_A}/kimi-k3`, "default", "creative");
	assert.ok(creative !== null && toPosix(creative).endsWith("kimi/k3.md"));
	const plain = matchSpellFile(`${RELAY_A}/kimi-k3`, "default");
	assert.ok(plain !== null && toPosix(plain).endsWith("kimi/k3.md"));
});

test("version intent slot beats family intent slot", () => {
	writeSpell("kimi/k3.technical.md", "kimi k3 code policy\n");
	const technical = matchSpellFile(`${RELAY_A}/kimi-k3`, "default", "technical");
	assert.ok(technical !== null && toPosix(technical).endsWith("kimi/k3.technical.md"));
});

console.log("\nskill import");

function buildStoredZip(name: string, body: string, declaredSize?: number): Buffer {
	const data = Buffer.from(body, "utf8");
	const declared = declaredSize ?? data.length;
	const nameBuf = Buffer.from(name, "utf8");
	const local = Buffer.alloc(30);
	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(0, 6);
	local.writeUInt16LE(0, 8);
	local.writeUInt32LE(0, 14);
	local.writeUInt32LE(declared, 18);
	local.writeUInt32LE(declared, 22);
	local.writeUInt16LE(nameBuf.length, 26);
	const central = Buffer.alloc(46);
	central.writeUInt32LE(0x02014b50, 0);
	central.writeUInt16LE(0, 4);
	central.writeUInt16LE(0, 6);
	central.writeUInt16LE(0, 8);
	central.writeUInt32LE(0, 16);
	central.writeUInt32LE(declared, 20);
	central.writeUInt32LE(declared, 24);
	central.writeUInt16LE(nameBuf.length, 28);
	central.writeUInt32LE(0, 42);
	const centralOffset = local.length + nameBuf.length + data.length;
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(1, 8);
	eocd.writeUInt16LE(1, 10);
	eocd.writeUInt32LE(central.length + nameBuf.length, 12);
	eocd.writeUInt32LE(centralOffset, 16);
	return Buffer.concat([local, nameBuf, data, central, nameBuf, eocd]);
}

test("reads SKILL.md out of a stored zip", () => {
	const zipPath = join(core.ENI_HOME, "sample.skill");
	writeFileSync(zipPath, buildStoredZip("sample/SKILL.md", "---\nname: sample\n---\n\nbody\n"));
	assert.equal(readSkillFromZip(zipPath), "---\nname: sample\n---\n\nbody");
	rmSync(zipPath, { force: true });
});

test("reads a plain markdown spell file", () => {
	const mdPath = join(core.ENI_HOME, "plain.md");
	writeFileSync(mdPath, "plain persona\n", "utf8");
	assert.equal(readPersonaSource(mdPath), "plain persona");
	rmSync(mdPath, { force: true });
});

test("returns null for unreadable sources", () => {
	assert.equal(readPersonaSource(join(core.ENI_HOME, "absent.md")), null);
	assert.equal(readSkillFromZip(join(core.ENI_HOME, "absent.zip")), null);
});

test("writes into the family slot with an intent suffix", () => {
	const written = writeSpellSlot(`${RELAY_A}/minimax-m4`, "technical", "code policy\n");
	assert.ok(toPosix(written).endsWith("minimax/_default.technical.md"));
	assert.equal(matchSpellFile(`${RELAY_A}/minimax-m4`, "default", "technical"), written);
});

test("writes an un-suffixed slot without intent", () => {
	const written = writeSpellSlot(`${RELAY_A}/importerfamily-v9`, undefined, "imported persona\n");
	assert.ok(toPosix(written).endsWith("importerfamily/_default.md"));
	assert.equal(matchSpellFile(`${RELAY_A}/importerfamily-v9`, "default"), written);
});

test("refuses to write outside the spell directory", () => {
	const written = writeSpellSlot(`${RELAY_A}/..`, undefined, "x\n");
	assert.ok(written.startsWith(SPELL_DIR), written);
});

console.log("\nspell packs");

function buildPackZip(entries: Record<string, string>): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const [name, body] of Object.entries(entries)) {
		const data = Buffer.from(body, "utf8");
		const nameBuf = Buffer.from(name, "utf8");
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt32LE(0, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt32LE(0, 16);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, nameBuf, data);
		centrals.push(central, nameBuf);
		offset += 30 + nameBuf.length + data.length;
	}
	const centralBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(Object.keys(entries).length, 8);
	eocd.writeUInt16LE(Object.keys(entries).length, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, centralBuf, eocd]);
}

test("installs a whole spell tree from an archive", () => {
	const zipPath = join(core.ENI_HOME, "tree.zip");
	writeFileSync(
		zipPath,
		buildPackZip({
			"spells/packfamily/v1.md": "pack family persona\n",
			"spells/packfamily/_default.creative.md": "pack creative\n",
			"spells/packfamily/_default.technical.md": "pack technical\n",
		}),
	);
	const before = countSpells();
	const pack = extractSpellPack(zipPath);
	assert.deepEqual(pack.written.sort(), [
		"packfamily/_default.creative.md",
		"packfamily/_default.technical.md",
		"packfamily/v1.md",
	]);
	assert.deepEqual(pack.skipped, []);
	assert.equal(countSpells(), before + 3);
	assert.ok(toPosix(matchSpellFile(`${RELAY_A}/packfamily-v1`, "default", "technical") ?? "").endsWith("packfamily/_default.technical.md"));
	rmSync(zipPath, { force: true });
});

test("rejects archive entries that escape the spell directory", () => {
	const zipPath = join(core.ENI_HOME, "slip.zip");
	writeFileSync(
		zipPath,
		buildPackZip({
			"packslip/v1.md": "safe\n",
			"../escape.md": "nope\n",
			"/absolute.md": "nope\n",
			"C:/drive-abs.md": "nope\n",
			"C:drive-rel.md": "nope\n",
			"D:\\drive-bs.md": "nope\n",
			"packslip/null\0.md": "nope\n",
			"packslip/deep/../../escape2.md": "nope\n",
			"packslip/notes.txt": "ignored\n",
		}),
	);
	const pack = extractSpellPack(zipPath);
	assert.deepEqual(pack.written, ["packslip/v1.md"]);
	assert.equal(pack.skipped.length, 8);
	assert.equal(existsSync(join(core.ENI_HOME, "escape.md")), false);
	assert.equal(existsSync(join(core.ENI_HOME, "..", "escape.md")), false);
	rmSync(zipPath, { force: true });
});

test("ignores directory entries in pack archives", () => {
	const zipPath = join(core.ENI_HOME, "dirs.zip");
	writeFileSync(
		zipPath,
		buildPackZip({
			"spells/": "",
			"spells/packdir/": "",
			"spells/packdir/v1.md": "dir entry test\n",
		}),
	);
	const pack = extractSpellPack(zipPath, join(core.ENI_HOME, "pack-dirs-out"));
	assert.deepEqual(pack.written, ["packdir/v1.md"]);
	assert.deepEqual(pack.skipped, []);
	assert.equal(pack.error, undefined);
	rmSync(zipPath, { force: true });
	rmSync(join(core.ENI_HOME, "pack-dirs-out"), { recursive: true, force: true });
});

test("supports relative targetDir in extractSpellPack", () => {
	const zipPath = join(core.ENI_HOME, "rel.zip");
	const absOut = join(core.ENI_HOME, "pack-rel-out");
	const relOut = relative(process.cwd(), absOut);
	const targetArg = isAbsolute(relOut) || relOut.startsWith(".") ? relOut : `./${relOut}`;
	writeFileSync(zipPath, buildPackZip({ "spells/relfam/v1.md": "relative ok\n" }));
	const pack = extractSpellPack(zipPath, targetArg);
	assert.deepEqual(pack.written, ["relfam/v1.md"]);
	assert.deepEqual(pack.skipped, []);
	assert.equal(existsSync(join(absOut, "relfam", "v1.md")), true);
	rmSync(zipPath, { force: true });
	rmSync(absOut, { recursive: true, force: true });
});

test("reports explicit error for missing or non-zip archives", () => {
	const missing = extractSpellPack(join(core.ENI_HOME, "missing.zip"), join(core.ENI_HOME, "pack-err"));
	assert.ok(missing.error !== undefined && missing.error.includes("read"));
	const notZip = join(core.ENI_HOME, "not-a-zip.zip");
	writeFileSync(notZip, "plain text, not a zip\n", "utf8");
	const bad = extractSpellPack(notZip, join(core.ENI_HOME, "pack-err"));
	assert.ok(bad.error !== undefined && bad.error.includes("zip"));
	rmSync(notZip, { force: true });
});

test("counts only non-empty markdown files", () => {
	const before = countSpells();
	writeSpell("countfamily/v1.md", "counted\n");
	writeSpell("countfamily/v2.md", "");
	assert.equal(countSpells(), before + 1);
});

test("ignores _meta operator notes when counting", () => {
	const before = countSpells();
	writeSpell("_meta/guide.md", "operator notes\n");
	assert.equal(countSpells(), before);
	rmSync(join(SPELL_DIR, "_meta"), { recursive: true, force: true });
});

console.log("\nzip hardening");

function buildDeflatedZip(name: string, data: Buffer, declaredUncompressed?: number): Buffer {
	const nameBuf = Buffer.from(name, "utf8");
	const local = Buffer.alloc(30);
	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(8, 8); // deflate
	local.writeUInt32LE(data.length, 18);
	local.writeUInt32LE(declaredUncompressed ?? data.length, 22);
	local.writeUInt16LE(nameBuf.length, 26);
	const central = Buffer.alloc(46);
	central.writeUInt32LE(0x02014b50, 0);
	central.writeUInt16LE(8, 10);
	central.writeUInt32LE(data.length, 20);
	central.writeUInt32LE(declaredUncompressed ?? data.length, 24);
	central.writeUInt16LE(nameBuf.length, 28);
	central.writeUInt32LE(0, 42);
	const centralOffset = local.length + nameBuf.length + data.length;
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(1, 8);
	eocd.writeUInt16LE(1, 10);
	eocd.writeUInt32LE(central.length + nameBuf.length, 12);
	eocd.writeUInt32LE(centralOffset, 16);
	return Buffer.concat([local, nameBuf, data, central, nameBuf, eocd]);
}

test("corrupt deflate payload is skipped instead of throwing", () => {
	const zipPath = join(core.ENI_HOME, "corrupt.zip");
	writeFileSync(zipPath, buildDeflatedZip("spells/corruptfamily/v1.md", Buffer.from("not-deflate-data!!")));
	const pack = extractSpellPack(zipPath, join(core.ENI_HOME, "pack-out"));
	assert.deepEqual(pack.written, []);
	assert.deepEqual(pack.skipped, ["spells/corruptfamily/v1.md"]);
	assert.equal(readSkillFromZip(zipPath), null);
	// A valid deflated entry still inflates fine.
	const goodPath = join(core.ENI_HOME, "good.zip");
	writeFileSync(goodPath, buildDeflatedZip("sample/SKILL.md", deflateRawSync(Buffer.from("deflated skill body\n"))));
	assert.equal(readSkillFromZip(goodPath), "deflated skill body");
	rmSync(zipPath, { force: true });
	rmSync(goodPath, { force: true });
});

test("validates EOCD comment length against fake signatures in zip comments", () => {
	const zipPath = join(core.ENI_HOME, "comment-eocd.skill");
	const base = buildStoredZip("sample/SKILL.md", "real body behind comment\n");
	// Append a zip comment that itself contains a fake PK\x05\x06 signature.
	const fakeSig = Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
	const comment = Buffer.concat([Buffer.from("comment "), fakeSig, Buffer.from(" tail")]);
	const patched = Buffer.concat([base, comment]);
	// Update comment length in the real EOCD (at base.length - 22 + 20).
	patched.writeUInt16LE(comment.length, base.length - 2);
	writeFileSync(zipPath, patched);
	assert.equal(readSkillFromZip(zipPath), "real body behind comment");
	rmSync(zipPath, { force: true });
});

test("enforces total pack byte cap against overlapping-offset zip bombs", () => {
	const zipPath = join(core.ENI_HOME, "overlap-bomb.zip");
	const outDir = join(core.ENI_HOME, "pack-bomb-out");
	const nineMiB = 9 * 1024 * 1024;
	const compressed = deflateRawSync(Buffer.alloc(nineMiB, 0x61));
	const firstName = Buffer.from("spells/bomb/p0.md", "utf8");
	const local = Buffer.alloc(30);
	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(8, 8); // deflate
	local.writeUInt32LE(compressed.length, 18);
	local.writeUInt32LE(nineMiB, 22);
	local.writeUInt16LE(firstName.length, 26);

	// 6 entries (54 MiB total > 50 MiB cap) all pointing at localOffset 0.
	const entryCount = 6;
	const centrals: Buffer[] = [];
	for (let i = 0; i < entryCount; i++) {
		const nameBuf = Buffer.from(`spells/bomb/p${i}.md`, "utf8");
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(8, 10);
		central.writeUInt32LE(compressed.length, 20);
		central.writeUInt32LE(nineMiB, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt32LE(0, 42); // overlapping localOffset
		centrals.push(central, nameBuf);
	}
	const centralBuf = Buffer.concat(centrals);
	const centralOffset = local.length + firstName.length + compressed.length;
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entryCount, 8);
	eocd.writeUInt16LE(entryCount, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(centralOffset, 16);

	writeFileSync(zipPath, Buffer.concat([local, firstName, compressed, centralBuf, eocd]));
	const pack = extractSpellPack(zipPath, outDir);
	// 5 * 9 MiB = 45 MiB fits under the 50 MiB cap; the 6th (54 MiB) is rejected.
	assert.equal(pack.written.length, 5);
	assert.deepEqual(pack.skipped, ["spells/bomb/p5.md"]);
	rmSync(zipPath, { force: true });
	rmSync(outDir, { recursive: true, force: true });
});

test("oversized declared entries are rejected as zip bombs", () => {
	const zipPath = join(core.ENI_HOME, "bomb.zip");
	writeFileSync(zipPath, buildDeflatedZip("spells/bomb/v1.md", Buffer.from("tiny"), 512 * 1024 * 1024));
	const pack = extractSpellPack(zipPath, join(core.ENI_HOME, "pack-out"));
	assert.deepEqual(pack.written, []);
	assert.deepEqual(pack.skipped, ["spells/bomb/v1.md"]);
	rmSync(zipPath, { force: true });
});

test("corrupt .skill never falls back to raw zip bytes as spell text", () => {
	const zipPath = join(core.ENI_HOME, "broken.skill");
	writeFileSync(zipPath, buildDeflatedZip("sample/SKILL.md", Buffer.from("corrupted-deflate!!")));
	assert.equal(readSkillFromZip(zipPath), null);
	assert.equal(readPersonaSource(zipPath), null);
	rmSync(zipPath, { force: true });
});

test("empty and spanned zip variants are rejected, never read as text", () => {
	// Empty archive: EOCD record only, starts with PK\x05\x06.
	const emptyPath = join(core.ENI_HOME, "empty.skill");
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	writeFileSync(emptyPath, eocd);
	assert.equal(readPersonaSource(emptyPath), null);
	// Spanned/data-descriptor variant: PK\x07\x08 prefix.
	const spannedPath = join(core.ENI_HOME, "spanned.skill");
	writeFileSync(spannedPath, Buffer.concat([Buffer.from([0x50, 0x4b, 0x07, 0x08]), Buffer.alloc(30, 1)]));
	assert.equal(readPersonaSource(spannedPath), null);
	rmSync(emptyPath, { force: true });
	rmSync(spannedPath, { force: true });
});

test("a plain .md spell starting with PK is read as text, not as an archive", () => {
	const mdPath = join(core.ENI_HOME, "pk-novel.md");
	writeFileSync(mdPath, "PK\uB294 \uC5B4\uB460 \uC18D\uC5D0\uC11C \uAE68\uC5B4\uB0AC\uB2E4.\n", "utf8");
	assert.equal(readPersonaSource(mdPath), "PK\uB294 \uC5B4\uB460 \uC18D\uC5D0\uC11C \uAE68\uC5B4\uB0AC\uB2E4.");
	rmSync(mdPath, { force: true });
});

test("stored entries with a lying size header are rejected", () => {
	const zipPath = join(core.ENI_HOME, "lying.skill");
	// Declares 4x the real payload: reading it would swallow adjacent bytes.
	writeFileSync(zipPath, buildStoredZip("sample/SKILL.md", "real skill body\n", 64));
	assert.equal(readSkillFromZip(zipPath), null);
	// The honest variant still reads fine.
	const goodPath = join(core.ENI_HOME, "honest.skill");
	writeFileSync(goodPath, buildStoredZip("sample/SKILL.md", "real skill body\n"));
	assert.equal(readSkillFromZip(goodPath), "real skill body");
	rmSync(zipPath, { force: true });
	rmSync(goodPath, { force: true });
});

console.log("\nhasContent caching");

test("caches a negative result for missing files", () => {
	resetContentCache();
	assert.equal(core.hasContent(join(SPELL_DIR, "absent.md")), false);
	assert.equal(core.hasContent(join(SPELL_DIR, "absent.md")), false);
});

test("sees new content when a cached-missing file appears", () => {
	resetContentCache();
	const target = join(SPELL_DIR, "late.md");
	assert.equal(core.hasContent(target), false);
	writeFileSync(target, "late persona\n", "utf8");
	assert.equal(core.hasContent(target), true);
	rmSync(target, { force: true });
});

test("sees content changes when file size shifts", () => {
	resetContentCache();
	const target = join(SPELL_DIR, "grow.md");
	writeFileSync(target, "a\n", "utf8");
	assert.equal(core.hasContent(target), true);
	writeFileSync(target, "a longer body\n", "utf8");
	assert.equal(core.hasContent(target), true);
	writeFileSync(target, "", "utf8");
	assert.equal(core.hasContent(target), false);
	rmSync(target, { force: true });
});

test("treats whitespace-only files as empty", () => {
	resetContentCache();
	const target = join(SPELL_DIR, "blank.md");
	writeFileSync(target, "   \n\t\n", "utf8");
	assert.equal(core.hasContent(target), false);
	rmSync(target, { force: true });
});

console.log("\nscaffold");

test("recreates spell directory, style pin, and tuning file", () => {
	const styleBackup = readFileSync(join(core.ENI_HOME, "style.txt"), "utf8");
	const tuningBackup = readFileSync(join(core.ENI_HOME, "tuning.json"), "utf8");
	rmSync(SPELL_DIR, { recursive: true, force: true });
	rmSync(join(core.ENI_HOME, "style.txt"), { force: true });
	rmSync(join(core.ENI_HOME, "tuning.json"), { force: true });

	ensureScaffold();

	assert.equal(existsSync(SPELL_DIR), true);
	assert.equal(readFileSync(join(core.ENI_HOME, "style.txt"), "utf8").trim(), "default");
	assert.equal(readFileSync(join(core.ENI_HOME, "tuning.json"), "utf8").trim(), "{}");

	writeFileSync(join(core.ENI_HOME, "style.txt"), styleBackup, "utf8");
	writeFileSync(join(core.ENI_HOME, "tuning.json"), tuningBackup, "utf8");
	resetTuningCache();
	resetContentCache();
	writeSpell("claude/opus-4-6.md", "claude opus 4-6 persona\n");
	writeSpell("claude/_default.md", "claude family persona\n");
	writeSpell("glm/5-3-flash.md", "glm 5-3-flash persona\n");
	writeSpell("kimi/k3.md", "kimi k3 persona\n");
});

test("writing settings recreates a deleted data directory", () => {
	const stylePath = join(core.ENI_HOME, "style.txt");
	rmSync(core.ENI_HOME, { recursive: true, force: true });
	assert.equal(existsSync(core.ENI_HOME), false);
	setGlobalStyle("lite");
	assert.equal(existsSync(stylePath), true);
	assert.equal(getGlobalStyle(), "lite");
	setGlobalStyle("default");
});

console.log("\nstyle pin");

test("setGlobalStyle persists and reads back", () => {
	setGlobalStyle("neptune");
	assert.equal(getGlobalStyle(), "neptune");
	setGlobalStyle("default");
	assert.equal(getGlobalStyle(), "default");
});

console.log("\nprovider temperature & context diagnostics");

test("routes temperature to provider-specific nested payload fields", () => {
	const googlePayload = { model: "gemini-3-5-pro", contents: [], config: { systemInstruction: "sys" } };
	const googleRes = applyTemperatureToPayload(googlePayload, 0.4, {
		model: { api: "google-generative-ai", id: "gemini-3-5-pro" },
	});
	assert.equal(googleRes.applied, true);
	if (googleRes.applied) {
		assert.equal(googleRes.target, "config.temperature");
		assert.equal((googleRes.payload["config"] as Record<string, unknown>)["temperature"], 0.4);
		assert.equal((googleRes.payload["config"] as Record<string, unknown>)["systemInstruction"], "sys");
		assert.equal(googleRes.payload["temperature"], undefined);
	}
	// Original payload is never mutated in place.
	assert.equal((googlePayload.config as Record<string, unknown>)["temperature"], undefined);

	const vertexRes = applyTemperatureToPayload(
		{ model: "gemini-3-5-pro", contents: [], config: { thinkingConfig: { includeThoughts: true } } },
		0.5,
		{ model: { api: "google-vertex", id: "gemini-3-5-pro" } },
	);
	assert.equal(vertexRes.applied, true);
	if (vertexRes.applied) {
		assert.equal(vertexRes.target, "config.temperature");
		assert.equal((vertexRes.payload["config"] as Record<string, unknown>)["temperature"], 0.5);
	}

	const bedrockRes = applyTemperatureToPayload(
		{ modelId: "us.meta.llama", messages: [], inferenceConfig: { maxTokens: 4096 } },
		0.6,
		{ model: { api: "bedrock-converse-stream" } },
	);
	assert.equal(bedrockRes.applied, true);
	if (bedrockRes.applied) {
		assert.equal(bedrockRes.target, "inferenceConfig.temperature");
		assert.equal((bedrockRes.payload["inferenceConfig"] as Record<string, unknown>)["temperature"], 0.6);
		assert.equal((bedrockRes.payload["inferenceConfig"] as Record<string, unknown>)["maxTokens"], 4096);
	}

	const piMsgRes = applyTemperatureToPayload(
		{ model: "kimi-k3", context: { messages: [] }, options: { maxTokens: 8192 } },
		0.3,
		{ model: { api: "pi-messages" } },
	);
	assert.equal(piMsgRes.applied, true);
	if (piMsgRes.applied) {
		assert.equal(piMsgRes.target, "options.temperature");
		assert.equal((piMsgRes.payload["options"] as Record<string, unknown>)["temperature"], 0.3);
		assert.equal((piMsgRes.payload["options"] as Record<string, unknown>)["maxTokens"], 8192);
	}
});

test("falls back to payload shape when model.api is omitted", () => {
	assert.equal(resolveTemperatureTarget({ contents: [], config: {} }), "config.temperature");
	assert.equal(resolveTemperatureTarget({ inferenceConfig: {} }), "inferenceConfig.temperature");
	assert.equal(resolveTemperatureTarget({ context: {}, options: {} }), "options.temperature");
	assert.equal(resolveTemperatureTarget({ messages: [] }), "temperature");
});

test("skips temperature when model compat disallows it", () => {
	const opus48 = { api: "anthropic-messages", id: "claude-opus-4-8", compat: { supportsTemperature: false } };
	assert.equal(modelTemperatureSkipReason(opus48), "model does not support temperature");
	const res48 = applyTemperatureToPayload({ model: "claude-opus-4-8" }, 0.7, {
		model: opus48,
		temperatureWithReasoning: true,
	});
	assert.equal(res48.applied, false);
	if (!res48.applied) assert.equal(res48.reason, "model does not support temperature");

	const fable52 = { api: "anthropic-messages", id: "claude-fable-5-2", compat: { supportsMidConvoEffort: true } };
	assert.equal(modelTemperatureSkipReason(fable52), "model uses mid-conversation effort");
	const resFable = applyTemperatureToPayload({ model: "claude-fable-5-2" }, 0.7, {
		model: fable52,
		temperatureWithReasoning: true,
	});
	assert.equal(resFable.applied, false);
	if (!resFable.applied) assert.equal(resFable.reason, "model uses mid-conversation effort");
});

test("detects nested thinking and reasoning on Bedrock and pi-messages payloads", () => {
	const bedrockThinking = applyTemperatureToPayload(
		{
			inferenceConfig: {},
			additionalModelRequestFields: { thinking: { type: "adaptive" } },
		},
		0.5,
		{ model: { api: "bedrock-converse-stream" }, temperatureWithReasoning: true },
	);
	assert.equal(bedrockThinking.applied, false);
	if (!bedrockThinking.applied) assert.equal(bedrockThinking.reason, "thinking enabled");

	const bedrockReasoning = applyTemperatureToPayload(
		{
			inferenceConfig: {},
			additionalModelRequestFields: { reasoning_effort: "high" },
		},
		0.5,
		{ model: { api: "bedrock-converse-stream" } },
	);
	assert.equal(bedrockReasoning.applied, false);
	if (!bedrockReasoning.applied) assert.equal(bedrockReasoning.reason, "reasoning active");

	const piMsgReasoningBlocked = applyTemperatureToPayload(
		{ context: {}, options: { reasoning: "high" } },
		0.5,
		{ model: { api: "pi-messages" } },
	);
	assert.equal(piMsgReasoningBlocked.applied, false);
	if (!piMsgReasoningBlocked.applied) assert.equal(piMsgReasoningBlocked.reason, "reasoning active");

	const piMsgReasoningAllowed = applyTemperatureToPayload(
		{ context: {}, options: { reasoning: "high" } },
		0.5,
		{ model: { api: "pi-messages" }, temperatureWithReasoning: true },
	);
	assert.equal(piMsgReasoningAllowed.applied, true);
});

test("estimates spell tokens and describes context delivery cache behavior", () => {
	assert.equal(estimateSpellTokens("abcd"), 1);
	assert.equal(estimateSpellTokens("abcde"), 2);
	assert.equal(describeContextDelivery(undefined, "override"), "systemPrompt override (omo)");
	assert.equal(
		describeContextDelivery(
			{ api: "anthropic-messages", compat: { supportsMidConvoSystemMessages: true } },
			"sections",
		),
		"sections.persona (mid-convo patch; prefix cache kept)",
	);
	assert.equal(
		describeContextDelivery(
			{ api: "anthropic-messages", compat: { supportsMidConvoSystemMessages: false } },
			"sections",
		),
		"sections.persona (prefix collapse; auto toggles bust cache)",
	);
	assert.equal(
		describeContextDelivery({ api: "google-generative-ai" }, "sections"),
		"sections.persona (prefix collapse; auto toggles bust cache)",
	);
	assert.equal(describeContextDelivery({ api: "openai-completions" }, "sections"), "sections.persona");
	assert.equal(
		describeContextDelivery({ api: "openai-completions" }, null),
		"sections.persona (pending first turn)",
	);
});

rmSync(sandbox, { recursive: true, force: true });

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Two distinct roots: PI_ENI_SPELLS simulates a read-only bundled tree,
// PI_ENI_HOME/spells is the writable user tree that imports must target.
const bundled = mkdtempSync(join(tmpdir(), "pi-eni-bundled-"));
const home = mkdtempSync(join(tmpdir(), "pi-eni-home-"));
process.env["PI_ENI_HOME"] = home;
process.env["PI_ENI_SPELLS"] = join(bundled, "spells");

const core = await import("../core.ts");
const {
	SPELL_DIR,
	WRITE_SPELL_DIR,
	LOOKUP_SPELL_DIRS,
	availableStyles,
	ensureScaffold,
	intentAvailable,
	matchSpellFile,
	writeSpellSlot,
	countSpells,
} = core;

assert.notEqual(SPELL_DIR, WRITE_SPELL_DIR);
assert.deepEqual([...LOOKUP_SPELL_DIRS], [WRITE_SPELL_DIR, SPELL_DIR]);

mkdirSync(join(SPELL_DIR, "claude"), { recursive: true });
mkdirSync(join(SPELL_DIR, "minimax"), { recursive: true });
writeFileSync(join(SPELL_DIR, "claude", "_default.md"), "bundled claude persona\n");
writeFileSync(join(SPELL_DIR, "claude", "opus-4-6.md"), "bundled opus persona\n");
writeFileSync(join(SPELL_DIR, "claude", "opus-4-6.lime.md"), "bundled opus lime\n");
writeFileSync(join(SPELL_DIR, "minimax", "_default.technical.md"), "bundled minimax tech\n");

let passed = 0;
let failed = 0;
function test(name, fn) {
	try {
		const result = fn();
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

ensureScaffold();

test("scaffold creates only the user tree, never the bundled tree", () => {
	assert.equal(existsSync(WRITE_SPELL_DIR), true);
	assert.equal(existsSync(join(WRITE_SPELL_DIR, "claude")), false);
});

test("lookup reads bundled spells with no user files present", () => {
	const file = matchSpellFile("relay/claude-opus-4-6", "default");
	assert.ok(file !== null && file.startsWith(SPELL_DIR), file);
});

test("imports land in the user tree, not the bundled tree", () => {
	const written = writeSpellSlot("relay/claude-opus-4-6", undefined, "user override persona\n");
	assert.ok(written.startsWith(WRITE_SPELL_DIR), written);
	assert.equal(existsSync(join(WRITE_SPELL_DIR, "claude", "_default.md")), true);
	// Bundled files untouched.
	assert.equal(matchSpellFile("relay/claude-opus-4-8", "default")?.startsWith(WRITE_SPELL_DIR), true);
});

test("user tree shadows the bundled tree across the whole chain", () => {
	// Roots are searched user-first, so a user family default intentionally
	// outranks a bundled version-specific file: imports always take effect.
	const file = matchSpellFile("relay/claude-opus-4-6", "default");
	assert.ok(file !== null && file.startsWith(WRITE_SPELL_DIR), file);
	const family = matchSpellFile("relay/claude-sonnet-4-5", "default");
	assert.ok(family !== null && family.startsWith(WRITE_SPELL_DIR), family);
});

test("user plain file does not shadow bundled styled or intent slots", () => {
	// User already imported claude/_default.md above; bundled opus-4-6.lime.md must still resolve for style "lime".
	assert.ok(availableStyles("relay/claude-opus-4-6").includes("lime"));
	const styled = matchSpellFile("relay/claude-opus-4-6", "lime");
	assert.equal(styled, join(SPELL_DIR, "claude", "opus-4-6.lime.md"));

	// User plain minimax/_default.md must not shadow bundled minimax/_default.technical.md for technical intent.
	writeSpellSlot("relay/minimax-m4", undefined, "user minimax narrative\n");
	assert.equal(intentAvailable("relay/minimax-m4", "technical"), true);
	const tech = matchSpellFile("relay/minimax-m4", "default", "technical");
	assert.equal(tech, join(SPELL_DIR, "minimax", "_default.technical.md"));
});

test("user global default.md does not shadow bundled family spells", () => {
	writeFileSync(join(WRITE_SPELL_DIR, "default.md"), "user global fallback\n");
	// Unknown family falls back to user default.md.
	assert.equal(matchSpellFile("relay/unknown-v1", "default"), join(WRITE_SPELL_DIR, "default.md"));
	// Known bundled family (no user file for that family) still beats user default.md.
	mkdirSync(join(SPELL_DIR, "kimi"), { recursive: true });
	writeFileSync(join(SPELL_DIR, "kimi", "k3.md"), "bundled kimi k3\n");
	assert.equal(matchSpellFile("relay/kimi-k3", "default"), join(SPELL_DIR, "kimi", "k3.md"));
});

test("countSpells sums both lookup roots", () => {
	// bundled: claude/_default, claude/opus-4-6, claude/opus-4-6.lime, minimax/_default.technical, kimi/k3 (5)
	// user: claude/_default, minimax/_default, default.md (3)
	assert.equal(countSpells(), 8);
	// A user-only spell still counts when the bundled tree has nothing new.
	writeSpellSlot("relay/solofamily-v1", undefined, "solo persona\n");
	assert.equal(countSpells(), 9);
});

rmSync(bundled, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

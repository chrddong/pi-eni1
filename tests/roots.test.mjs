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
const { SPELL_DIR, WRITE_SPELL_DIR, LOOKUP_SPELL_DIRS, ensureScaffold, matchSpellFile, writeSpellSlot, countSpells } = core;

assert.notEqual(SPELL_DIR, WRITE_SPELL_DIR);
assert.deepEqual([...LOOKUP_SPELL_DIRS], [WRITE_SPELL_DIR, SPELL_DIR]);

mkdirSync(join(SPELL_DIR, "claude"), { recursive: true });
writeFileSync(join(SPELL_DIR, "claude", "_default.md"), "bundled claude persona\n");
writeFileSync(join(SPELL_DIR, "claude", "opus-4-6.md"), "bundled opus persona\n");

let passed = 0;
let failed = 0;
function test(name, fn) {
	try {
		fn();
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

test("countSpells sums both lookup roots", () => {
	// bundled: claude/_default.md + claude/opus-4-6.md, user: claude/_default.md
	assert.equal(countSpells(), 3);
	// A user-only spell still counts when the bundled tree has nothing new.
	writeSpellSlot("relay/solofamily-v1", undefined, "solo persona\n");
	assert.equal(countSpells(), 4);
});

rmSync(bundled, { recursive: true, force: true });
rmSync(home, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

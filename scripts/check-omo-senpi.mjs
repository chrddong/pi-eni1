// Checks that senpi (the omo engine) still provides what index.ts relies on.
//
// Compiles scripts/omo-host-contract.ts, which assigns senpi's real
// ExtensionAPI to the structural contract of the omo path in index.ts, against
// the installed senpi declarations. Skips (exit 0) when senpi is not
// installed, unless OMO_REQUIRE_SENPI=1. SENPI_DIR picks a specific copy.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findSenpi } from "./find-senpi.mjs";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const senpi = findSenpi();
if (senpi === null) {
	console.log("senpi not found (set SENPI_DIR); skipped");
	process.exit(process.env["OMO_REQUIRE_SENPI"] === "1" ? 1 : 0);
}
const version = JSON.parse(readFileSync(join(senpi, "package.json"), "utf8")).version;
console.log(`senpi ${version} at ${senpi}`);

const base = JSON.parse(readFileSync(join(repo, "tsconfig.json"), "utf8"));
const dir = mkdtempSync(join(tmpdir(), "pi-eni-omo-senpi-"));
try {
	writeFileSync(
		join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				...base.compilerOptions,
				typeRoots: [join(repo, "node_modules", "@types")],
				paths: { "@code-yeongyu/senpi": [join(senpi, "dist", "index.d.ts")] },
			},
			files: [join(repo, "scripts", "omo-host-contract.ts")],
		}),
	);
	execFileSync(process.execPath, [join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", join(dir, "tsconfig.json")], {
		stdio: "inherit",
	});
	console.log("PASS senpi provides the API index.ts uses on omo");
} catch {
	console.error("FAIL senpi no longer matches scripts/omo-host-contract.ts");
	process.exitCode = 1;
} finally {
	rmSync(dir, { recursive: true, force: true });
}

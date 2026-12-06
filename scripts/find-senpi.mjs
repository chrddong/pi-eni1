// Locates an installed senpi (the omo engine). senpi needs Node 24+ and is not
// a dependency of this repo, so omo checks use whatever copy omo itself ships.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function npmRootGlobal() {
	try {
		return execFileSync("npm", ["root", "-g"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return null;
	}
}

/** Returns the senpi package directory, or null. `SENPI_DIR` wins when set. */
export function findSenpi() {
	const fromEnv = process.env["SENPI_DIR"];
	if (fromEnv !== undefined && fromEnv.length > 0) return existsSync(join(fromEnv, "package.json")) ? fromEnv : null;
	const nested = join("omo-ai", "node_modules", "@code-yeongyu", "senpi");
	const roots = [
		join(homedir(), ".local", "lib", "node_modules"),
		join(homedir(), ".bun", "install", "global", "node_modules"),
		npmRootGlobal(),
	].filter((root) => root !== null);
	for (const root of roots) {
		for (const candidate of [join(root, nested), join(root, "@code-yeongyu", "senpi")]) {
			if (existsSync(join(candidate, "dist", "index.d.ts"))) return candidate;
		}
	}
	return null;
}

// Builds dist/<name>/ with only runtime files, then zips it as
// dist/<name>-<version>.zip. Usage: npm run pack
import { mkdirSync, rmSync, cpSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// The folder and the archive are named after the repository. The plugin id in
// plugin.json is what YesPlayMusic keys settings and sessions by, so the folder
// name is cosmetic and safe to rename.
const name = pkg.name;
const dist = join(root, "dist");
const target = join(dist, name);
const zip = join(dist, `${name}-${manifest.version}.zip`);

const files = [
  "plugin.json", "index.js", "api.js", "models.js", "lyrics.js",
  "README.md", "CHANGELOG.md", "LICENSE", "NOTICE.md",
];

rmSync(target, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(target, { recursive: true });

for (const file of files) {
  if (!existsSync(join(root, file))) throw new Error(`missing ${file}`);
  cpSync(join(root, file), join(target, file));
}
cpSync(join(root, "locales"), join(target, "locales"), { recursive: true });

execFileSync("zip", ["-r", "-X", zip, name], { cwd: dist, stdio: "inherit" });
console.log(`\n${zip}`);

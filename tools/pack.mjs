// Builds dist/zero.netease/ with only runtime files, then zips it.
// Usage: npm run pack
import { mkdirSync, rmSync, cpSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "plugin.json"), "utf8"));
const dist = join(root, "dist");
const target = join(dist, manifest.id);
// The archive is named after the repository; the folder inside keeps the plugin
// id because YesPlayMusic keys settings, sessions and permissions by it.
const zip = join(dist, `ypm-netease-plugin-${manifest.version}.zip`);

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

execFileSync("zip", ["-r", "-X", zip, manifest.id], { cwd: dist, stdio: "inherit" });
console.log(`\n${zip}`);

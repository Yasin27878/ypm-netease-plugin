// Minimal YesPlayMusic host implementation for Node.js.
// It mirrors the documented host surface closely enough to run the plugin
// outside the app: storage, settings, crypto, translations and no-op UI.
// Only used by tests and the live smoke check; never shipped in the plugin.
import { createHash, createCipheriv } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const md5 = text => createHash("md5").update(String(text), "utf8").digest("hex");

const aesEcbEncrypt = (key, text) => {
  const cipher = createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  return Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]).toString("hex");
};

export function installHost({ settings = {}, platform = "darwin", dataDir = null } = {}) {
  const store = new Map();
  const calls = { invalidated: [], toasts: [], dialogs: [] };
  const files = dataDir ? join(dataDir, "files") : null;
  const safe = name => {
    const value = String(name);
    if (!files || value.startsWith("/") || value.split("/").some(part => !part || part === ".." ))
      throw new TypeError(`invalid file name: ${value}`);
    return join(files, value);
  };
  const host = {
    platform,
    arch: "arm64",
    dir: "/tmp/plugin",
    dataDir: dataDir || "/tmp/plugin-data",
    pid: 1,
    storage: {
      get: key => store.get(key),
      set: (key, value) => void store.set(key, value),
      remove: key => void store.delete(key),
    },
    setting: key => (key in settings ? String(settings[key]) : ""),
    language: () => "zh-CN",
    t: text => text,
    openURL: () => {},
    crypto: { md5, aesEcbEncrypt },
    cache: { invalidate: paths => void calls.invalidated.push(paths) },
    ui: {
      toast: text => void calls.toasts.push(text),
      dialog: async options => (calls.dialogs.push(options), true),
    },
    signInPrompt: () => {},
    files: {
      write(name, data) {
        const path = safe(name);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, typeof data === "string" ? Buffer.from(data) : Buffer.from(data));
        return pathToFileURL(path).href;
      },
      read: name => (existsSync(safe(name)) ? new Uint8Array(readFileSync(safe(name))) : null),
      readText: name => (existsSync(safe(name)) ? readFileSync(safe(name), "utf8") : null),
      url: name => (existsSync(safe(name)) ? pathToFileURL(safe(name)).href : null),
      remove: name => rmSync(safe(name), { force: true }),
    },
  };
  globalThis.host = host;
  return { host, calls, store };
}

export function resetHost() {
  delete globalThis.host;
}

export async function loadPlugin(root) {
  // Cache-busting query keeps repeated loads in one process isolated.
  const stamp = `?t=${Date.now()}${Math.random()}`;
  return import(pathToFileURL(join(root, "index.js")).href + stamp);
}

export const parse = json => JSON.parse(json);
export { md5, aesEcbEncrypt };

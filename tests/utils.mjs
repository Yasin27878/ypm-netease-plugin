// Shared test helpers: a mocked fetch that understands the plugin's EAPI
// envelope, so assertions can be made against the decrypted request payload.
import { createDecipheriv } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { installHost, loadPlugin } from "../tools/host.mjs";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEY = Buffer.from("e82ckenh8dichen8", "utf8");

export function decrypt(hex) {
  if (!hex) return null;
  const decipher = createDecipheriv("aes-128-ecb", KEY, null);
  const text = Buffer.concat([decipher.update(Buffer.from(hex, "hex")), decipher.final()]).toString("utf8");
  // The envelope is "<path>-36cd479b6b5-<json>-36cd479b6b5-<md5>".
  const parts = text.split("-36cd479b6b5-");
  try { return JSON.parse(parts.length >= 2 ? parts[1] : text); } catch { return { raw: text }; }
}

export async function setup({ settings = {}, routes = {}, session = true } = {}) {
  const { calls, store } = installHost({ settings });
  if (session) {
    store.set("cookies", { MUSIC_U: "session" });
    store.set("account", { id: "123", name: "Tester" });
  }
  const requests = [];
  globalThis.fetch = async (url, init) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const body = new URLSearchParams(String(init?.body || ""));
    const payload = path.startsWith("/eapi/") ? decrypt(body.get("params")) : Object.fromEntries(body);
    requests.push({ path, payload });
    const handler = routes[path] ?? routes["*"];
    if (!handler) return new Response(JSON.stringify({ code: 404, message: "接口未找到！" }), { status: 200 });
    const data = typeof handler === "function" ? handler(payload, requests) : handler;
    return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  };
  const plugin = await loadPlugin(root);
  return { plugin, calls, requests, store };
}

export const tracks = (...ids) => ids.map(id => ({
  id, name: `Track ${id}`, duration: 200000,
  ar: [{ id: "1", name: "Artist" }], al: { id: "9", name: "Album" }, dt: 200000,
}));

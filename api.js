const EAPI_KEY = "e82ckenh8dichen8";
const DOMAIN = "https://interfacepc.music.163.com";
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export function error(message, code) {
  return Object.assign(new Error(host.t(message)), code ? { code } : {});
}

export function parseCookie(text) {
  const result = {};
  for (const part of String(text || "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    if (/^[\w-]+$/.test(key)) result[key] = part.slice(i + 1).trim();
  }
  return result;
}

export function cookies() {
  return host.storage.get("cookies") || {};
}

export function setCookie(text) {
  host.storage.set("cookies", { ...cookies(), ...parseCookie(text) });
}

export function cookieString(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
}

export function hasSession() {
  return Boolean(cookies().MUSIC_U);
}

function deviceId() {
  let id = host.storage.get("deviceId");
  if (!id) {
    id = host.crypto.md5(`${Date.now()}:${Math.random()}`);
    host.storage.set("deviceId", id);
  }
  return id;
}

export function encrypt(path, data) {
  const text = JSON.stringify(data);
  const digest = host.crypto.md5(`nobody${path}use${text}md5forencrypt`);
  return host.crypto.aesEcbEncrypt(EAPI_KEY, `${path}-36cd479b6b5-${text}-36cd479b6b5-${digest}`);
}

export function normalizeServer(value) {
  if (!value) return null;
  let url;
  try { url = new URL(String(value).trim()); } catch { throw error("API 地址不正确，请填写完整的 http(s) 地址。", "setup"); }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw error("API 地址不正确，请填写完整的 http(s) 地址。", "setup");
  }
  return url.href.replace(/\/$/, "");
}

export function serverURL() {
  return normalizeServer(host.setting("server"));
}

// The optional server uses the public NeteaseCloudMusicApi route contract.
// Cookies go in a POST body so they never appear in URL query logs.
// `options` lets the settings dialog probe unsaved values without touching the
// saved session: `jar`, `server` (already normalised) and `persist: false`.
export async function api(route, path, data = {}, query = {}, options = {}) {
  const server = "server" in options ? options.server : serverURL();
  const jar = options.jar || cookies();
  let url, body, headers;
  if (server) {
    url = `${server}${route}`;
    body = new URLSearchParams({ ...query, cookie: cookieString(jar) }).toString();
    headers = { "Content-Type": "application/x-www-form-urlencoded" };
  } else {
    const header = {
      os: "osx", osver: "10.15.7", appver: "2.10.13", versioncode: "140",
      deviceId: deviceId(), requestId: `${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      __csrf: jar.__csrf || "", buildver: String(Math.floor(Date.now() / 1000)),
      resolution: "1920x1080", channel: "netease", ...jar,
    };
    url = `${options.domain || DOMAIN}${path.replace(/^\/api\//, "/eapi/")}`;
    body = new URLSearchParams({ params: encrypt(path, { ...data, e_r: false, header }) }).toString();
    headers = {
      "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT,
      Referer: "https://music.163.com/", Cookie: cookieString(header),
    };
  }
  let response;
  try {
    response = await fetch(url, { method: "POST", headers, body, signal: AbortSignal.timeout(options.timeout || 12000) });
  } catch {
    throw error("连接网易云失败，请检查网络、系统代理或自建 API 地址。");
  }
  if (!response.ok) throw error(`网易云请求失败（HTTP ${response.status}）。`);
  let result;
  try { result = await response.json(); } catch { throw error("网易云返回了无法解析的响应，接口可能已变更。"); }
  if (!result || typeof result !== "object") throw error("网易云返回了无法解析的响应，接口可能已变更。");
  const payload = server && ["/login/qr/key", "/login/status"].includes(route) ? (result.data || result) : result;
  if (!payload || typeof payload !== "object") throw error("网易云返回了无法解析的响应，接口可能已变更。");
  const code = Number(payload?.code ?? result.code ?? 200);
  if (!options.raw && code !== 200) {
    if (code === 301 || code === 302) throw error("请先登录网易云音乐。", "signIn");
    if (code === 401 || code === 403) throw error("网易云拒绝了请求，请重新登录或稍后再试。");
    throw error(`网易云：${payload?.message || payload?.msg || result.message || result.msg || code}`);
  }
  // Persist only successful responses and QR waiting states, never error pages.
  if (options.persist !== false && (code === 200 || (options.raw && [800, 801, 802, 803].includes(code)))) {
    const next = { ...cookies() };
    for (const line of response.headers.getSetCookie?.() || []) {
      const pair = line.split(";")[0];
      const entry = parseCookie(pair);
      for (const [key, value] of Object.entries(entry)) {
        if (!value || /;\s*max-age\s*=\s*0(?:;|$)/i.test(line)) delete next[key]; else next[key] = value;
      }
    }
    if (server && result.cookie) Object.assign(next, parseCookie(result.cookie));
    host.storage.set("cookies", next);
  }
  return payload;
}

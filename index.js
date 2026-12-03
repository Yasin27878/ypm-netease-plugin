import { api, cookies, setCookie, hasSession, error, parseCookie, normalizeServer } from "./api.js";
import { sid, image, toArtist, toAlbum, toPlaylist, toAccount, toTrack, mapTracks } from "./models.js";
import { buildLyrics } from "./lyrics.js";

const PAGE = 50;
let likesCache = null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const currentId = () => host.storage.get("account")?.id || "";
const pageOffset = value => Math.max(0, Math.floor(Number(value) || 0));
const numericId = value => {
  const id = sid(value);
  if (!/^\d+$/.test(id)) throw error("无效的网易云 ID。");
  return id;
};
const ours = track => track?.source === "zero.netease";
const reporting = () => host.setting("scrobble") === "true" && hasSession();

// 3.1 renamed the app-side cache controls; keep working on 3.0 where they are
// absent by feature-detecting instead of bumping minAppVersion.
function invalidate(...paths) {
  try {
    const call = host.cache?.invalidate;
    if (typeof call !== "function") return;
    call.call(host.cache, paths.length === 1 ? paths[0] : paths);
  } catch (e) {
    console.warn("cache.invalidate", e?.message);
  }
}

async function requireAccount() {
  if (!hasSession()) throw error("请先登录网易云音乐。", "signIn");
  const saved = host.storage.get("account");
  if (saved) return saved;
  const result = await account();
  if (!result) throw error("请先登录网易云音乐。", "signIn");
  return result;
}

async function details(ids) {
  if (!ids.length) return [];
  const chunks = [];
  for (let i = 0; i < ids.length; i += 500) chunks.push(ids.slice(i, i + 500).map(numericId));
  const result = [];
  // Limit concurrency and keep the original playlist order even if the server reorders songs.
  for (let i = 0; i < chunks.length; i += 3) {
    const batches = await Promise.all(chunks.slice(i, i + 3).map(async chunk => {
      const data = await api("/song/detail", "/api/v3/song/detail",
        { c: JSON.stringify(chunk.map(id => ({ id: Number(id) }))), ids: JSON.stringify(chunk) }, { ids: chunk.join(",") });
      return mapTracks(data.songs, data.privileges);
    }));
    result.push(...batches.flat());
  }
  const byId = new Map(result.map(t => [t.id, t]));
  return ids.map(id => byId.get(sid(id)) || {
    id: sid(id), name: host.t("歌曲已下架"), unavailable: true,
  });
}

export async function account() {
  if (!hasSession()) return null;
  let result;
  try { result = await api("/login/status", "/api/w/nuser/account/get"); }
  catch (e) {
    if (e.code !== "signIn") throw e;
    signOut();
    return null;
  }
  const value = toAccount(result.profile);
  if (!value?.id) { signOut(); return null; }
  if (currentId() !== value.id) likesCache = null;
  host.storage.set("account", value);
  return value;
}

export async function signIn() {
  likesCache = null;
  // A fresh sign-in must not accidentally return the previous user's profile.
  host.storage.remove("account");
  host.storage.remove("cookies");
  const manual = host.setting("cookie").trim();
  if (manual) {
    setCookie(manual);
    const value = await account();
    if (!value) throw error("Cookie 已失效，请重新获取自己的网易云 Cookie。", "signIn");
    return value;
  }
  if (host.setting("loginMethod") === "web") {
    if (typeof host.webSignIn !== "function") {
      throw error("此系统不支持网页登录，请在插件设置里选择扫码登录。", "setup");
    }
    let result;
    try {
      result = await host.webSignIn({
        url: "https://music.163.com/", cookiesOf: "https://music.163.com/", until: ["MUSIC_U"],
      });
    } catch (e) {
      // 3.1 allows web sign-in on every platform, but Windows needs WebView2
      // and Linux needs the WebKitGTK 4.1 helper process.
      throw error("网页登录未完成，请重试或改用扫码登录。", "signIn");
    }
    setCookie(result.cookie);
    const value = await account();
    if (!value) throw error("登录未完成，请重新登录。", "signIn");
    return value;
  }
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    const key = await api("/login/qr/key", "/api/login/qrcode/unikey", { type: 3 });
    if (!key.unikey) throw error("无法生成登录二维码，请稍后再试。");
    const qr = `https://music.163.com/login?codekey=${encodeURIComponent(key.unikey)}`;
    host.signInPrompt({ qr, text: host.t("请使用网易云音乐手机 App 扫码登录。") });
    while (Date.now() < deadline) {
      await wait(2000);
      const status = await api("/login/qr/check", "/api/login/qrcode/client/login",
        { key: key.unikey, type: 3 }, { key: key.unikey }, { raw: true });
      const code = Number(status.code);
      if (code === 800) break;
      if (code === 802) host.signInPrompt({ qr, text: host.t("已扫码，请在手机上确认登录。") });
      else if (code === 803) {
        const value = await account();
        if (!value) throw error("扫码已确认，但未获取到登录状态，请重试。", "signIn");
        return value;
      } else if (code !== 801) throw error("二维码登录失败，请重试或改用 Cookie 登录。");
    }
  }
  throw error("二维码登录超时，请重新登录。");
}

export function signOut() {
  host.storage.remove("cookies");
  host.storage.remove("account");
  likesCache = null;
  catalogueCache = null;
}

// 3.1 adds a "Test Connection" button. It must use the values typed in the
// settings dialog, not the saved ones, and must not persist the probe session.
export async function testConnection({ settings = {} } = {}) {
  const server = normalizeServer(settings.server ?? host.setting("server"));
  const manual = String(settings.cookie ?? "").trim();
  const jar = manual ? { ...cookies(), ...parseCookie(manual) } : cookies();
  const data = await api("/login/status", "/api/w/nuser/account/get", {}, {}, {
    jar, persist: false, raw: true, server, timeout: 8000,
  });
  const payload = data?.data && typeof data.data === "object" ? data.data : data;
  const profile = payload?.profile || payload?.account;
  const code = Number(payload?.code ?? 200);
  if (!profile) {
    if (code === 200 || code === 301 || code === 302) return host.t("连接成功，但尚未登录。");
    throw error(`网易云返回了异常状态（${payload?.code ?? "未知"}）。`, "setup");
  }
  return `${host.t("连接成功，当前账号：")}${profile.nickname || profile.userName || sid(profile.userId)}`;
}

export async function search({ query = "", kind = "tracks", offset = 0 } = {}) {
  const types = { tracks: 1, albums: 10, artists: 100, playlists: 1000 };
  if (!types[kind]) throw error("暂不支持此搜索类型。", "unsupported");
  if (!query.trim()) return { [kind]: [], more: false, total: 0 };
  offset = pageOffset(offset);
  const data = await api("/cloudsearch", "/api/cloudsearch/pc",
    { s: query, type: types[kind], limit: PAGE, offset, total: true },
    { keywords: query, type: types[kind], limit: PAGE, offset });
  const result = data.result || {};
  const fields = { tracks: ["songs", "songCount"], albums: ["albums", "albumCount"], artists: ["artists", "artistCount"], playlists: ["playlists", "playlistCount"] };
  const [field, count] = fields[kind];
  const raw = result[field] || [];
  const converters = { tracks: toTrack, albums: toAlbum, artists: toArtist, playlists: p => toPlaylist(p, currentId()) };
  const total = result[count];
  return {
    [kind]: raw.map(value => converters[kind](value)), total,
    more: raw.length > 0 && (total != null ? offset + raw.length < total : raw.length === PAGE),
  };
}

export async function suggest({ query = "" } = {}) {
  if (!query.trim()) return [];
  const data = await api("/search/suggest", "/api/search/suggest/keyword", { s: query }, { keywords: query, type: "mobile" });
  return (data.result?.allMatch || []).map(item => item.keyword).filter(Boolean);
}

export async function hotSearches() {
  const data = await api("/search/hot/detail", "/api/hotsearchlist/get");
  return (data.data || []).map(item => ({ word: item.searchWord, hint: item.content || undefined }));
}

export async function stream({ id, quality = "high" }) {
  id = numericId(id);
  quality = host.setting("quality") || quality;
  const level = { standard: "standard", high: "exhigh", lossless: "lossless" }[quality] || "exhigh";
  let data;
  try {
    data = await api("/song/url/v1", "/api/song/enhance/player/url/v1",
      { ids: JSON.stringify([Number(id)]), level, encodeType: "flac" }, { id, level });
  } catch (e) {
    if (e.code === "signIn" || e.code === "setup") throw e;
    data = await api("/song/url", "/api/song/enhance/player/url",
      { ids: JSON.stringify([Number(id)]), br: quality === "standard" ? 128000 : quality === "lossless" ? 999000 : 320000 },
      { id, br: quality === "standard" ? 128000 : quality === "lossless" ? 999000 : 320000 });
  }
  const item = (data.data || []).find(value => sid(value.id) === id);
  if (!item?.url || item.freeTrialInfo || item.freeTimeTrialPrivilege?.resConsumable) {
    throw error("此歌曲无法完整播放，可能需要 VIP、单独购买或不在当前地区提供。", "unavailable");
  }
  const url = new URL(item.url);
  if (!/^https?:$/.test(url.protocol)) throw error("网易云返回了无效的播放地址。", "unavailable");
  return {
    url: image(url.href), type: item.type, quality: item.level || level,
    bitRate: item.br, size: item.size,
    gain: item.gain, peak: item.peak,
    headers: { Referer: "https://music.163.com/" },
  };
}

export async function lyrics({ id }) {
  id = numericId(id);
  // yv/ytl/ytv ask for the karaoke track; older servers simply ignore them and
  // the parser falls back to plain LRC.
  const data = await api("/lyric", "/api/song/lyric",
    { id, lv: -1, tv: -1, rv: -1, kv: -1, yv: -1, ytl: true, ytv: true }, { id });
  return buildLyrics({
    lrc: data.lrc?.lyric || "",
    translation: data.tlyric?.lyric || "",
    yrc: data.yrc?.lyric || "",
    yrcTranslation: data.ytlyric?.lyric || "",
  });
}

export async function album({ id }) {
  id = numericId(id);
  const data = await api("/album", `/api/v1/album/${id}`, {}, { id });
  return { album: toAlbum(data.album), tracks: mapTracks(data.songs, data.privileges) };
}

export async function artist({ id }) {
  id = numericId(id);
  // Similar artists need a session; a failure must not break the artist page.
  const related = hasSession()
    ? api("/simi/artist", "/api/discovery/simiArtist", { artistid: Number(id) }, { id }).catch(() => ({}))
    : Promise.resolve({});
  const [info, songs, albums, simi] = await Promise.all([
    api("/artist/detail", "/api/artist/head/info/get", { id }, { id }),
    api("/artist/top/song", "/api/artist/top/song", { id }, { id }),
    // The artist album endpoint rejects requests that omit `id` from the body.
    api("/artist/album", `/api/artist/albums/${id}`, { id: Number(id), limit: 100, offset: 0, total: true }, { id, limit: 100 }),
    related,
  ]);
  return {
    artist: toArtist(info.data?.artist || albums.artist || { id }),
    tracks: mapTracks(songs.songs),
    albums: (albums.hotAlbums || []).map(toAlbum),
    related: (simi.artists || []).map(toArtist),
  };
}

export async function playlists() {
  const user = await requireAccount();
  const result = [];
  for (let offset = 0; ; offset += 1000) {
    const data = await api("/user/playlist", "/api/user/playlist",
      { uid: user.id, limit: 1000, offset, includeVideo: false }, { uid: user.id, limit: 1000, offset });
    const items = data.playlist || [];
    result.push(...items.map(p => toPlaylist(p, user.id)));
    if (!data.more || !items.length) break;
  }
  return result;
}

export async function playlist({ id }) {
  id = numericId(id);
  const data = await api("/playlist/detail", "/api/v6/playlist/detail", { id, n: 100000, s: 0 }, { id, s: 0 });
  if (!data.playlist) throw error("歌单不存在或当前账号无权访问。");
  const p = data.playlist;
  let tracks = mapTracks(p.tracks, data.privileges);
  if (p.trackIds?.length) {
    const byId = new Map(tracks.map(t => [t.id, t]));
    const missing = p.trackIds.filter(t => !byId.has(sid(t.id))).map(t => sid(t.id));
    for (const t of await details(missing)) byId.set(t.id, t);
    tracks = p.trackIds.map(t => byId.get(sid(t.id)));
  } else if (p.trackCount > tracks.length) {
    throw error("网易云未返回完整歌单，请重新登录后重试。");
  }
  return { ...toPlaylist(p, currentId()), tracks };
}

async function likedIds() {
  const user = await requireAccount();
  if (likesCache?.uid === user.id && likesCache.expires > Date.now()) return likesCache.ids;
  const data = await api("/likelist", "/api/song/like/get", { uid: user.id }, { uid: user.id });
  const ids = (data.ids || []).map(sid);
  likesCache = { uid: user.id, ids, expires: Date.now() + 45000 };
  return ids;
}

export async function liked({ offset = 0 } = {}) {
  offset = pageOffset(offset);
  const ids = await likedIds();
  return { tracks: await details(ids.slice(offset, offset + PAGE)), more: offset + PAGE < ids.length };
}

export async function isLiked({ ids = [] }) {
  if (!hasSession()) return Object.fromEntries(ids.map(id => [id, false]));
  const liked = new Set(await likedIds());
  return Object.fromEntries(ids.map(id => [id, liked.has(sid(id))]));
}

export async function like({ id, on }) {
  await requireAccount();
  id = numericId(id);
  await api("/like", "/api/radio/like", { alg: "itembased", trackId: id, like: Boolean(on), time: "3" }, { id, like: Boolean(on) });
  likesCache = null;
  invalidate("library/tracks", "library");
}

export async function library({ kind = "tracks", offset = 0 } = {}) {
  offset = pageOffset(offset);
  if (kind === "tracks") {
    const page = await liked({ offset });
    return { tracks: page.tracks, more: page.more };
  }
  if (kind === "albums") {
    const albums = await savedAlbums({ offset });
    return { albums, more: albums.length === PAGE };
  }
  if (kind === "artists") {
    await requireAccount();
    const data = await api("/artist/sublist", "/api/artist/sublist", { limit: PAGE, offset, total: true }, { limit: PAGE, offset });
    const artists = (data.artists || []).map(a => ({ ...toArtist(a), following: true }));
    return { artists, more: artists.length === PAGE };
  }
  if (kind === "playlists") {
    const all = await playlists();
    return { playlists: all.slice(offset, offset + PAGE), more: offset + PAGE < all.length, total: all.length };
  }
  throw error("此媒体库类型不支持。", "unsupported");
}

export async function savedAlbums({ offset = 0 } = {}) {
  await requireAccount();
  offset = pageOffset(offset);
  const data = await api("/album/sublist", "/api/album/sublist", { limit: PAGE, offset, total: true }, { limit: PAGE, offset });
  const albums = (data.data || []).map(a => ({ ...toAlbum(a), saved: true }));
  // The 3.0 album library reads the raw result as a list, bypassing the source
  // adapter that accepts { albums, more }. An empty page ends library paging.
  return albums;
}

export async function saveAlbum({ id, on }) {
  await requireAccount();
  id = numericId(id);
  const result = await api("/album/sub", `/api/album/${on ? "sub" : "unsub"}`, { id }, { id, t: on ? 1 : 0 });
  invalidate("library/albums", "library", `album/${id}`);
  return result;
}

export async function followArtist({ id, on }) {
  await requireAccount();
  id = numericId(id);
  const result = await api("/artist/sub", `/api/artist/${on ? "sub" : "unsub"}`, { artistId: id, artistIds: JSON.stringify([id]) }, { id, t: on ? 1 : 0 });
  invalidate("library/artists", `artist/${id}`);
  return result;
}

export async function savePlaylist({ id, on }) {
  await requireAccount();
  id = numericId(id);
  const result = await api("/playlist/subscribe", `/api/playlist/${on ? "subscribe" : "unsubscribe"}`, { id }, { id, t: on ? 1 : 0 });
  invalidate("library/playlists", `playlist/${id}`);
  return result;
}

export async function createPlaylist({ name }) {
  const user = await requireAccount();
  if (!name?.trim()) throw error("歌单名称不能为空。");
  const data = await api("/playlist/create", "/api/playlist/create", { name: name.trim(), privacy: 0, type: "NORMAL" }, { name: name.trim() });
  invalidate("library/playlists", "profile", "home");
  return { ...toPlaylist(data.playlist, user.id), mine: true };
}

async function editable(id) {
  await requireAccount();
  const list = (await playlists()).find(p => p.id === numericId(id));
  if (!list?.mine || list.fixed) throw error("只能修改自己创建的普通歌单。");
}

export async function renamePlaylist({ id, name }) {
  await editable(id);
  if (!name?.trim()) throw error("歌单名称不能为空。");
  const result = await api("/playlist/name/update", "/api/playlist/update/name", { id, name: name.trim() }, { id, name: name.trim() });
  invalidate("library/playlists", `playlist/${id}`);
  return result;
}

export async function deletePlaylist({ id }) {
  await editable(id);
  const pid = numericId(id);
  const result = await api("/playlist/delete", "/api/playlist/remove", { ids: JSON.stringify([pid]) }, { id: pid });
  invalidate("library/playlists", "profile", "playlist");
  return result;
}

async function editTracks(id, trackIds, op) {
  await editable(id);
  const pid = numericId(id);
  const ids = trackIds.map(numericId);
  if (!ids.length) return;
  const result = await api("/playlist/tracks", "/api/playlist/manipulate/tracks",
    { op, pid, trackIds: JSON.stringify(ids), imme: "true" }, { op, pid, tracks: ids.join(",") });
  invalidate(`playlist/${pid}`, "library/playlists");
  return result;
}

export const addToPlaylist = ({ id, trackIds }) => editTracks(id, trackIds, "add");
export const removeFromPlaylist = ({ id, trackIds }) => editTracks(id, trackIds, "del");

// `to` is the final zero-based position after the item is removed.
export async function movePlaylistTrack({ id, from, to } = {}) {
  await editable(id);
  const pid = numericId(id);
  from = Number(from);
  to = Number(to);
  const data = await api("/playlist/detail", "/api/v6/playlist/detail", { id: pid, n: 100000, s: 0 }, { id: pid, s: 0 });
  const ids = (data.playlist?.trackIds || []).map(item => sid(item.id));
  if (!ids.length) throw error("歌单为空。", "unsupported");
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= ids.length || to < 0 || to >= ids.length) {
    throw error("歌曲位置无效。");
  }
  if (from === to) return;
  const next = ids.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  // NetEase validates the order against the server's current list, so the full
  // id array has to be sent; a partial list is rejected with Invalid trackIds.
  const result = await api("/song/order/update", "/api/playlist/manipulate/tracks",
    { op: "update", pid, trackIds: JSON.stringify(next), imme: "true" },
    { pid, ids: JSON.stringify(next) });
  invalidate(`playlist/${pid}`);
  return result;
}

async function daily() {
  await requireAccount();
  const data = await api("/recommend/songs", "/api/v3/discovery/recommend/songs");
  return mapTracks(data.data?.dailySongs || data.recommend || []);
}

async function recommended() {
  const data = hasSession()
    ? await api("/recommend/resource", "/api/v1/discovery/recommend/resource")
    : await api("/personalized", "/api/personalized/playlist", { limit: 24, total: true, n: 1000 }, { limit: 24 });
  return (data.recommend || data.result || []).map(p => toPlaylist(p, currentId()));
}

function discoveryPage(kind, values = {}) {
  return `${kind}?${new URLSearchParams(values)}`;
}

function discoveryTabs(selected) {
  return [
    ["概览", "discover", "discover"],
    ["精选歌单", "playlists", discoveryPage("playlists", { cat: "全部", order: "hot", offset: 0 })],
    ["排行榜", "charts", "charts"],
    ["新碟上架", "albums", discoveryPage("albums", { area: "ALL", offset: 0 })],
  ].map(([title, kind, page]) => ({ title: host.t(title), page, selected: selected === kind }));
}

async function publicPlaylists({ cat = "全部", order = "hot", offset = 0, before = 0, limit = PAGE } = {}) {
  if (order === "quality") {
    const data = await api("/top/playlist/highquality", "/api/playlist/highquality/list",
      { cat, limit, lasttime: before, total: true }, { cat, limit, before });
    const raw = data.playlists || [];
    const cursor = Number(data.lasttime ?? raw.at(-1)?.updateTime);
    const more = raw.length > 0 && Boolean(data.more) && Number.isFinite(cursor) && cursor > 0 && (!before || cursor < before);
    return { playlists: raw.map(p => toPlaylist(p, currentId())), more, cursor };
  }
  const data = await api("/top/playlist", "/api/playlist/list", { cat, order, limit, offset, total: true }, { cat, order, limit, offset });
  const playlists = (data.playlists || []).map(p => toPlaylist(p, currentId()));
  const more = playlists.length > 0 && (data.more != null ? Boolean(data.more) :
    data.total != null ? offset + playlists.length < data.total : playlists.length === limit);
  return { playlists, more };
}

async function newAlbums({ area = "ALL", offset = 0, limit = PAGE } = {}) {
  const data = await api("/album/new", "/api/album/new", { area, limit, offset, total: true }, { area, limit, offset });
  const albums = (data.albums || []).map(toAlbum);
  const more = albums.length > 0 && (data.more != null ? Boolean(data.more) :
    data.total != null ? offset + albums.length < data.total : albums.length === limit);
  return { albums, more };
}

async function charts() {
  const data = await api("/toplist", "/api/toplist");
  return (data.list || []).map(p => toPlaylist(p, currentId()));
}

// Category metadata changes slowly. Keep only a short-lived in-memory copy,
// keyed by API server so switching servers cannot reuse another server's data.
let catalogueCache = null;
async function playlistCatalogue() {
  const server = host.setting("server").trim();
  if (catalogueCache?.server === server && catalogueCache.expires > Date.now()) return catalogueCache.value;
  const data = await api("/playlist/catlist", "/api/playlist/catalogue");
  const value = { categories: data.categories || {}, sub: data.sub || [] };
  catalogueCache = { server, value, expires: Date.now() + 10 * 60 * 1000 };
  return value;
}

function playlistFilters(cat, order, catalogue) {
  const choice = name => ({ title: host.t(name), page: discoveryPage("playlists", { cat: name, order, offset: 0 }), selected: cat === name });
  const featured = ["全部", "华语", "欧美", "日语", "流行", "摇滚", "民谣", "电子", "轻音乐"];
  const groups = Object.entries(catalogue.categories).map(([id, title]) => ({
    title: host.t(title),
    options: catalogue.sub.filter(item => String(item.category) === id && item.name).map(item => choice(item.name)),
  })).filter(group => group.options.length);
  return [
    [...featured.map(choice), ...(groups.length ? [{ title: host.t("更多分类"), groups }] : [])],
    [["热门", "hot"], ["精品", "quality"]].map(([title, value]) => ({
      title: host.t(title), page: discoveryPage("playlists", { cat, order: value, offset: 0 }), selected: order === value,
    })),
  ];
}

async function discovery() {
  const [lists, releases, rankings] = await Promise.allSettled([
    publicPlaylists({ limit: 12 }), newAlbums({ limit: 12 }), charts(),
  ]);
  const section = (result, title, field, morePage, transform = value => value) => ({
    title: host.t(title), style: "shelf", morePage,
    [field]: result.status === "fulfilled" ? transform(result.value) : [],
    empty: result.status === "rejected" ? result.reason.message : host.t("暂无内容"),
  });
  // Partial service failures leave the other sections available. If all fail,
  // surface the error so the app offers its regular retry action.
  if ([lists, releases, rankings].every(result => result.status === "rejected")) throw lists.reason;
  return {
    title: host.t("发现音乐"), subtitle: host.t("探索热门歌单、新碟和排行榜"), tabs: discoveryTabs("discover"),
    sections: [
      section(lists, "热门歌单", "playlists", discoveryPage("playlists", { cat: "全部", order: "hot", offset: 0 }), value => value.playlists),
      section(releases, "新碟上架", "albums", discoveryPage("albums", { area: "ALL", offset: 0 }), value => value.albums),
      section(rankings, "排行榜", "playlists", "charts", value => value.slice(0, 6)),
    ],
  };
}

function pagination(kind, values, offset, count, more) {
  const links = [];
  if (offset > 0) links.push({ title: host.t("上一页"), page: discoveryPage(kind, { ...values, offset: Math.max(0, offset - PAGE) }) });
  if (more && count > 0) links.push({ title: host.t("下一页"), page: discoveryPage(kind, { ...values, offset: offset + count }) });
  // Paging controls live in the filter row: that is the row the 3.0 renderer
  // always shows, and it keeps the controls visible without a separate section.
  return links.length ? [links] : [];
}

function qualityPagination(cat, before, trail, result) {
  const links = [];
  if (before > 0) links.push({
    title: host.t(trail.length ? "上一页" : "第一页"),
    page: discoveryPage("playlists", { cat, order: "quality", before: trail.at(-1) || 0, trail: trail.slice(0, -1).join(",") }),
  });
  if (result.more) links.push({
    title: host.t("下一页"),
    page: discoveryPage("playlists", { cat, order: "quality", before: result.cursor, trail: [...trail, before].join(",") }),
  });
  return links.length ? [links] : [];
}

export async function home() {
  const [lists, songs] = await Promise.allSettled([recommended(), hasSession() ? daily() : Promise.resolve([])]);
  const modes = hasSession() ? [
    { title: host.t("每日推荐"), subtitle: host.t("每天为你推荐"), tracks: songs.status === "fulfilled" ? songs.value : [], note: songs.status === "rejected" ? songs.reason.message : undefined },
    { title: host.t("私人 FM"), subtitle: host.t("随心发现喜欢的音乐"), station: "personal-fm" },
  ] : [];
  return { title: host.t("网易云音乐"), sections: [
    ...(modes.length ? [{ style: "modes", modes }] : []),
    { title: host.t("推荐歌单"), style: "shelf", playlists: lists.status === "fulfilled" ? lists.value : [], empty: lists.status === "rejected" ? lists.reason.message : undefined },
    { title: host.t("探索"), links: [{ title: host.t("发现音乐"), page: "discover" }, { title: host.t("排行榜"), page: "charts" }, { title: host.t("音乐云盘"), page: "cloud" }] },
  ] };
}

export async function browse({ page = "" } = {}) {
  if (!page || page === "discover") return discovery();
  if (page === "charts") {
    return { title: host.t("排行榜"), tabs: discoveryTabs("charts"), sections: [{ style: "grid", playlists: await charts() }] };
  }
  if (page === "daily") return { title: host.t("每日推荐"), sections: [{ tracks: await daily() }] };
  // Continue accepting links cached by versions 1.0.x.
  if (/^playlists(?::\d+)?$/.test(page) || page.startsWith("playlists?")) {
    const params = new URLSearchParams(page.includes("?") ? page.slice(page.indexOf("?") + 1) : "");
    const offset = pageOffset(params.get("offset") ?? page.split(":")[1]);
    const cat = params.get("cat")?.trim() || "全部";
    if (cat.length > 64) throw error("无效的歌单分类。", "unsupported");
    const order = params.get("order") === "quality" ? "quality" : "hot";
    const value = Number(params.get("before"));
    const before = Number.isSafeInteger(value) && value > 0 ? value : 0;
    const trail = (params.get("trail") || "").split(",").filter(Boolean).map(Number)
      .filter(value => Number.isSafeInteger(value) && value >= 0).slice(-400);
    const [result, catalogue] = await Promise.all([
      publicPlaylists({ cat, order, offset, before }),
      playlistCatalogue().catch(() => ({ categories: {}, sub: [] })),
    ]);
    return {
      title: host.t("精选歌单"), tabs: discoveryTabs("playlists"),
      filters: [...playlistFilters(cat, order, catalogue), ...(order === "quality" ? qualityPagination(cat, before, trail, result) :
        pagination("playlists", { cat, order }, offset, result.playlists.length, result.more))],
      sections: [
        { style: "grid", playlists: result.playlists, empty: host.t("此分类暂无歌单") },
      ],
    };
  }
  if (page === "albums" || page.startsWith("albums?")) {
    const params = new URLSearchParams(page.includes("?") ? page.slice(page.indexOf("?") + 1) : "");
    const offset = pageOffset(params.get("offset"));
    const areas = [["全部", "ALL"], ["华语", "ZH"], ["欧美", "EA"], ["日本", "JP"], ["韩国", "KR"]];
    const area = areas.some(([, value]) => value === params.get("area")) ? params.get("area") : "ALL";
    const result = await newAlbums({ area, offset });
    return {
      title: host.t("新碟上架"), tabs: discoveryTabs("albums"),
      filters: [areas.map(([title, value]) => ({
        title: host.t(title), page: discoveryPage("albums", { area: value, offset: 0 }), selected: area === value,
      })), ...pagination("albums", { area }, offset, result.albums.length, result.more)],
      sections: [
        { style: "grid", albums: result.albums, empty: host.t("此地区暂无新碟") },
      ],
    };
  }
  if (page === "cloud" || page.startsWith("cloud?") || /^cloud:\d+$/.test(page)) {
    await requireAccount();
    const params = new URLSearchParams(page.includes("?") ? page.slice(page.indexOf("?") + 1) : "");
    const offset = pageOffset(params.get("offset") ?? page.split(":")[1]);
    const data = await api("/user/cloud", "/api/v1/cloud/get", { limit: PAGE, offset }, { limit: PAGE, offset });
    const tracks = (data.data || []).map(item => {
      const raw = item.simpleSong || {};
      const t = toTrack({ ...raw, id: item.songId || raw.id, name: raw.name || item.songName, cs: true });
      if (!t.artists.length && item.artist) t.artists = [{ id: "", name: item.artist }];
      if (!t.album?.name && item.album) t.album = { id: "", name: item.album };
      return t;
    });
    return {
      title: host.t("音乐云盘"),
      filters: pagination("cloud", {}, offset, tracks.length, Boolean(data.hasMore)),
      sections: [{ tracks, empty: host.t("音乐云盘为空") }],
    };
  }
  throw error("此页面不存在。", "unsupported");
}

const disliked = () => host.storage.get("disliked") || [];

async function fmBatch() {
  const data = await api("/personal_fm", "/api/v1/radio/get");
  return mapTracks(data.data || []);
}

export async function station({ id, seed } = {}) {
  if (id !== "personal-fm") throw error("不支持此电台。", "unsupported");
  await requireAccount();
  // `seed` is the track the player is continuing from; skipping it (and anything
  // disliked) avoids handing the same songs back when a batch is requested again.
  const skip = new Set([...disliked(), ...(seed ? [sid(seed)] : [])]);
  let tracks = (await fmBatch()).filter(track => !skip.has(track.id));
  if (!tracks.length) tracks = (await fmBatch()).filter(track => !skip.has(track.id));
  return { tracks, more: true };
}

export async function dislike({ id } = {}) {
  const trackId = numericId(id);
  const list = disliked().filter(value => value !== trackId);
  list.push(trackId);
  host.storage.set("disliked", list.slice(-500));
  if (!hasSession()) return;
  // The service-side "not interested" report is best effort: some deployments and
  // API servers do not expose it, and the local filter already applies.
  try {
    await api("/fm_trash", "/api/radio/trash/get", { id: trackId, songId: trackId, time: 25 }, { id: trackId, time: 25 });
  } catch (e) {
    console.warn("dislike", e?.message);
  }
}

export async function recent() {
  await requireAccount();
  const data = await api("/record/recent/song", "/api/play-record/song/list", { limit: 100 }, { limit: 100 });
  return mapTracks((data.data?.list || []).map(item => item.data).filter(Boolean));
}

export async function similar({ id }) {
  id = numericId(id);
  const data = await api("/simi/song", "/api/v1/discovery/simiSong", { songid: id, limit: PAGE, offset: 0 }, { id, limit: PAGE });
  return mapTracks(data.songs || []);
}

export async function profile() {
  const user = await requireAccount();
  const uid = numericId(user.id);
  const [info, lists, record] = await Promise.all([
    api("/user/detail", `/api/v1/user/detail/${uid}`, {}, { uid }),
    playlists(),
    api("/user/record", "/api/v1/play/record", { uid, type: 0 }, { uid, type: 0 }).catch(() => null),
  ]);
  const p = info.profile || {};
  const played = (record?.allData || [])
    .map(item => ({ track: toTrack(item.song || {}), plays: Number(item.playCount) || 0 }))
    .filter(item => item.track.id);
  const artists = new Map();
  for (const { track, plays } of played) {
    for (const artist of track.artists) {
      if (!artist.id) continue;
      const entry = artists.get(artist.id) || { artist, plays: 0 };
      entry.plays += plays;
      artists.set(artist.id, entry);
    }
  }
  const topArtists = [...artists.values()].sort((a, b) => b.plays - a.plays).slice(0, 6);
  const topTracks = played.slice().sort((a, b) => b.plays - a.plays).slice(0, 5)
    .map(({ track, plays }) => ({ ...track, plays }));
  return {
    name: p.nickname || user.name, imageUrl: image(p.avatarUrl || user.imageUrl), signature: p.signature,
    badges: info.level != null ? [`Lv.${info.level}`] : [],
    facts: [
      { label: host.t("关注"), value: String(p.follows ?? 0) },
      { label: host.t("粉丝"), value: String(p.followeds ?? 0) },
    ],
    stats: [{ label: host.t("累计听歌"), value: info.listenSongs || 0 }, { label: host.t("创建的歌单"), value: lists.filter(p => p.mine).length, link: "playlists" }],
    topArtists: topArtists.length ? topArtists : undefined,
    topTracks: topTracks.length ? { title: host.t("最常听"), tracks: topTracks } : undefined,
    playlists: lists.filter(p => p.mine),
  };
}

const CLIENT_LOG = "https://clientlog.music.163.com";
const started = new Map();
const durations = new Map();

const startLog = id => ({
  action: "startplay",
  json: { id, type: "song", mainsite: "1", mainsiteWeb: "1", content: "id=0" },
});

const playLog = (id, time) => ({
  action: "play",
  json: {
    id, type: "song", download: 0, end: "playend", sourceId: "0", time,
    wifi: 0, source: "list", mainsite: "1", mainsiteWeb: "1", content: "id=0",
  },
});

async function sendLogs(entries) {
  for (const entry of entries) {
    await api("/scrobble", "/api/feedback/weblog", { logs: JSON.stringify([entry]) }, {}, { domain: CLIENT_LOG });
  }
}

async function submitListen(trackId, seconds) {
  // nowPlaying already sent the start log in 3.1; 3.0 only has played/scrobble.
  const hadStart = started.has(trackId);
  started.delete(trackId);
  if (host.setting("server").trim()) {
    // A server submits both logs itself.
    await api("/scrobble", "/api/feedback/weblog", {}, { id: trackId, sourceid: "0", time: seconds });
    return;
  }
  await sendLogs(hadStart ? [playLog(trackId, seconds)] : [startLog(trackId), playLog(trackId, seconds)]);
}

async function estimateSeconds(id) {
  const cached = durations.get(id);
  if (cached && cached.expires > Date.now()) return cached.seconds;
  const data = await api("/song/detail", "/api/v3/song/detail",
    { c: JSON.stringify([{ id: Number(id) }]), ids: JSON.stringify([id]) }, { ids: id });
  const ms = Number(data.songs?.[0]?.dt) || 0;
  const seconds = Math.max(1, Math.min(240, Math.round(ms / 1000) || 240));
  durations.set(id, { seconds, expires: Date.now() + 3600 * 1000 });
  return seconds;
}

// Playback callbacks receive every source, so only this plugin's tracks count.
export async function nowPlaying({ track } = {}) {
  if (!ours(track) || !reporting()) return;
  const trackId = numericId(track.id);
  started.set(trackId, Date.now());
  if (host.setting("server").trim()) return;
  try {
    await sendLogs([startLog(trackId)]);
  } catch (e) {
    console.warn("nowPlaying", e?.message);
  }
}

export async function scrobble({ track, played } = {}) {
  if (!ours(track) || !reporting()) return;
  const trackId = numericId(track.id);
  const seconds = Math.floor(Number(played) / 1000);
  if (!(seconds > 0)) return;
  try {
    await submitListen(trackId, seconds);
  } catch (e) {
    console.warn("scrobble", e?.message);
  }
}

// 3.0's "played" callback has no duration; the track length is a close enough
// estimate because the app only calls it once a track has been heard through.
export async function played({ id } = {}) {
  const trackId = numericId(id);
  if (!reporting()) return;
  try {
    await submitListen(trackId, await estimateSeconds(trackId));
  } catch (e) {
    console.warn("played", e?.message);
  }
}

const threadOf = value => `R_SO_4_${numericId(value)}`;

const toComment = (c = {}) => {
  const reply = (c.beReplied || []).find(item => item?.content);
  return {
    id: sid(c.commentId), text: c.content || "",
    user: c.user ? { id: sid(c.user.userId), name: c.user.nickname || "", imageUrl: image(c.user.avatarUrl) } : undefined,
    time: Number(c.time) || undefined,
    likes: Number(c.likedCount) || 0,
    liked: Boolean(c.liked),
    replyTo: reply ? { id: sid(reply.commentId), user: { name: reply.user?.nickname || "" }, text: reply.content || "" } : undefined,
  };
};

export async function comments({ id, sort = "hot", offset = 0 } = {}) {
  const trackId = numericId(id);
  offset = pageOffset(offset);
  const threadId = threadOf(trackId);
  const data = await api(sort === "hot" ? "/comment/hot" : "/comment/music",
    `/api/v1/resource/comments/${threadId}`,
    { limit: PAGE, offset, total: true },
    { id: trackId, type: 0, limit: PAGE, offset });
  const raw = sort === "hot" ? data.hotComments || [] : data.comments || [];
  const total = Number(data.total) || 0;
  return {
    comments: raw.map(toComment),
    total: total || undefined,
    more: sort === "hot" ? false : Boolean(data.more) || (total > 0 && offset + raw.length < total),
  };
}

export async function postComment({ id, text, replyTo } = {}) {
  await requireAccount();
  const trackId = numericId(id);
  const content = String(text || "").trim();
  if (!content) throw error("评论内容不能为空。");
  const threadId = threadOf(trackId);
  const parent = replyTo ? numericId(replyTo) : "";
  const data = await api("/comment", "/api/v1/resource/comments/add",
    { threadId, content, ...(parent ? { commentId: parent } : {}) },
    { type: 0, id: trackId, content, ...(parent ? { commentId: parent } : {}) });
  const raw = data.comment || data.data?.comment;
  return raw ? toComment(raw) : null;
}

export async function likeComment({ id, commentId, on } = {}) {
  await requireAccount();
  const trackId = numericId(id);
  const cid = numericId(commentId);
  return api("/comment/like", "/api/v1/comment/like",
    { threadId: threadOf(trackId), commentId: cid, action: on ? "like" : "cancel", t: on ? 1 : 0 },
    { type: 0, id: trackId, cid, t: on ? 1 : 0 });
}

// The menu must resolve without network access; it only reads the track payload.
export function trackMenu({ track } = {}) {
  if (!ours(track)) return [];
  const items = [{ id: "copyLink", title: host.t("复制歌曲链接") }];
  if (track.album?.id) items.push({ id: "openAlbum", title: host.t("查看专辑") });
  if (track.artists?.[0]?.id) items.push({ id: "openArtist", title: host.t("查看歌手") });
  return items;
}

export function menuAction({ id, track } = {}) {
  if (id === "copyLink" && track?.id) return { copy: `https://music.163.com/song?id=${sid(track.id)}` };
  if (id === "openAlbum" && track?.album?.id) return { open: { kind: "album", id: sid(track.album.id) } };
  if (id === "openArtist" && track?.artists?.[0]?.id) return { open: { kind: "artist", id: sid(track.artists[0].id) } };
  return { toast: host.t("此操作不可用。") };
}

// Live smoke check against the public NetEase endpoints.
// No account is used and nothing is written to the app; only public data is read.
// Set NETEASE_API to a self-hosted API address to run the same checks through it.
import { installHost } from "./host.mjs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = process.env.NETEASE_API || "";

installHost({ settings: { server } });
const plugin = await import(`file://${join(root, "index.js")}?smoke=${Date.now()}`);

const TRACK = 1901371647; // 起风了
const ALBUM = 35278187;
const ARTIST = 6452;

const checks = [];
const check = async (name, fn, verify = () => {}) => {
  try {
    const value = await fn();
    verify(value);
    checks.push({ name, ok: true });
    console.log(`ok   ${name}`);
  } catch (e) {
    checks.push({ name, ok: false, error: e });
    console.log(`FAIL ${name}: ${e.code || ""} ${e.message}`);
  }
};

await check("search tracks", () => plugin.search({ query: "起风了", kind: "tracks" }), value => {
  if (!value.tracks.length) throw new Error("no tracks returned");
});
await check("search albums", () => plugin.search({ query: "起风了", kind: "albums" }), value => {
  if (!value.albums.length) throw new Error("no albums returned");
});
await check("search artists", () => plugin.search({ query: "周杰伦", kind: "artists" }), value => {
  if (!value.artists.length) throw new Error("no artists returned");
});
await check("search playlists", () => plugin.search({ query: "华语", kind: "playlists" }), value => {
  if (!value.playlists.length) throw new Error("no playlists returned");
});
await check("suggest", () => plugin.suggest({ query: "起风" }), value => {
  if (!value.length) throw new Error("no suggestions");
});
await check("hot searches", () => plugin.hotSearches(), value => {
  if (!value.length) throw new Error("no hot searches");
});
await check("lyrics", () => plugin.lyrics({ id: TRACK }), value => {
  if (!value.lrc) throw new Error("no lrc");
  if (!value.lines?.length) throw new Error("no parsed lines");
});
await check("album", () => plugin.album({ id: ALBUM }), value => {
  if (!value.album?.id || !value.tracks.length) throw new Error("incomplete album");
});
await check("artist", () => plugin.artist({ id: ARTIST }), value => {
  if (!value.artist?.id) throw new Error("no artist");
  if (!value.albums.length) throw new Error("no artist albums");
});
await check("comments hot", () => plugin.comments({ id: TRACK, sort: "hot" }), value => {
  if (!value.comments.length) throw new Error("no hot comments");
});
await check("comments paged", () => plugin.comments({ id: TRACK, sort: "new", offset: 0 }), value => {
  if (!value.comments.length) throw new Error("no comments");
});
await check("home", () => plugin.home(), value => {
  if (!value.sections?.length) throw new Error("no home sections");
});
await check("browse discover", () => plugin.browse({}), value => {
  if (!value.sections?.length) throw new Error("no discovery sections");
});
await check("browse charts", () => plugin.browse({ page: "charts" }), value => {
  if (!value.sections?.[0]?.playlists?.length) throw new Error("no charts");
});
await check("browse playlist category", () => plugin.browse({ page: "playlists?cat=%E5%8D%8E%E8%AF%AD&order=hot&offset=0" }), value => {
  if (!value.sections?.[0]?.playlists?.length) throw new Error("no playlists");
});
await check("browse new albums", () => plugin.browse({ page: "albums?area=ZH&offset=0" }), value => {
  if (!value.sections?.[0]?.albums?.length) throw new Error("no albums");
});
await check("playlist", () => plugin.playlist({ id: 24381616 }), value => {
  if (!value.tracks?.length) throw new Error("no tracks");
});
// Playback needs an account for most tracks; without one the expected result is
// the `unavailable` error, which still proves the endpoint and error path work.
try {
  const value = await plugin.stream({ id: TRACK, quality: "high" });
  if (!/^https:/.test(value.url)) throw new Error("bad stream url");
  checks.push({ name: "stream", ok: true });
  console.log("ok   stream");
} catch (e) {
  const expected = e.code === "unavailable";
  checks.push({ name: "stream", ok: expected });
  console.log(`${expected ? "ok  " : "FAIL"} stream${expected ? " (unavailable without an account, as expected)" : `: ${e.message}`}`);
}

const failed = checks.filter(item => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed${server ? ` via ${server}` : ""}`);
if (failed.length) process.exit(1);

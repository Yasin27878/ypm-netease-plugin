import test from "node:test";
import assert from "node:assert/strict";
import { setup, tracks } from "./utils.mjs";

test("lyrics: plain LRC lines carry timings and ends", async () => {
  const { plugin } = await setup({
    session: false,
    routes: {
      "/eapi/song/lyric": {
        code: 200,
        lrc: { lyric: "[00:01.00]first\n[00:03.50]second\n[00:05.000]third" },
        tlyric: { lyric: "[00:01.02]第一\n[00:03.48]第二" },
      },
    },
  });
  const lyrics = await plugin.lyrics({ id: "1" });
  assert.equal(lyrics.lines.length, 3);
  assert.deepEqual(lyrics.lines.map(line => line.start), [1000, 3500, 5000]);
  assert.equal(lyrics.lines[0].end, 3500);
  assert.equal(lyrics.lines[0].translation, "第一");
  assert.equal(lyrics.lines[2].translation, undefined);
  assert.ok(lyrics.lrc.includes("[00:01.00]first"));
});

test("lyrics: karaoke YRC produces word-level timings", async () => {
  const yrc = "[0,0](0,0,0) 作词 : 某人\n[1000,2000](1000,500,0)你(1500,500,0)好";
  const { plugin } = await setup({
    session: false,
    routes: {
      "/eapi/song/lyric": { code: 200, lrc: { lyric: "[00:01.00]你好" }, yrc: { lyric: yrc } },
    },
  });
  const lyrics = await plugin.lyrics({ id: "1" });
  const line = lyrics.lines.find(item => item.text === "你好");
  assert.equal(line.start, 1000);
  assert.equal(line.end, 3000);
  assert.deepEqual(line.words.map(word => word.text), ["你", "好"]);
  assert.equal(line.words[1].start, 1500);
});

test("album model maps release kind, saved date and copyright", async () => {
  const { plugin } = await setup({
    session: false,
    routes: {
      "/eapi/v1/album/9": {
        code: 200,
        album: { id: 9, name: "A", type: "EP", publishTime: 1700000000000, company: "Label", size: 4 },
        songs: [{ id: 1, name: "S", ar: [{ id: "1", name: "Artist" }], dt: 1000, st: 0 }],
      },
    },
  });
  const value = await plugin.album({ id: "9" });
  assert.equal(value.album.kind, "ep");
  assert.equal(value.album.copyright, "Label");
  assert.equal(value.album.released, "2023-11-14");
  assert.equal(value.tracks[0].name, "S");
});

test("comments: hot and paged results map to the Comment shape", async () => {
  const comment = {
    commentId: 5, content: "hi", time: 1700000000000, likedCount: 3, liked: true,
    user: { userId: 7, nickname: "nick", avatarUrl: "http://p1.music.126.net/a.jpg" },
    beReplied: [{ commentId: 6, user: { nickname: "other" }, content: "reply" }],
  };
  const { plugin } = await setup({
    session: false,
    routes: {
      "/eapi/v1/resource/comments/R_SO_4_1": { code: 200, total: 120, more: true, hotComments: [comment], comments: [comment] },
    },
  });
  const hot = await plugin.comments({ id: "1", sort: "hot" });
  assert.equal(hot.comments.length, 1);
  assert.equal(hot.comments[0].user.name, "nick");
  assert.equal(hot.comments[0].user.imageUrl, "https://p1.music.126.net/a.jpg");
  assert.equal(hot.comments[0].replyTo.text, "reply");
  assert.equal(hot.comments[0].likes, 3);
  assert.equal(hot.more, false);

  const fresh = await plugin.comments({ id: "1", sort: "new", offset: 50 });
  assert.equal(fresh.more, true);
  assert.equal(fresh.total, 120);
});

test("library: followed artists are paginated and flagged", async () => {
  const { plugin } = await setup({
    routes: { "/eapi/artist/sublist": { code: 200, artists: [{ id: 3, name: "A", picUrl: "http://a/b.jpg" }] } },
  });
  const value = await plugin.library({ kind: "artists" });
  assert.equal(value.artists[0].name, "A");
  assert.equal(value.artists[0].following, true);
  assert.equal(value.more, false);
});

test("like: refreshes the app-side library cache", async () => {
  const { plugin, calls } = await setup({ routes: { "/eapi/radio/like": { code: 200 } } });
  await plugin.like({ id: "10", on: true });
  assert.deepEqual(calls.invalidated.at(-1), ["library/tracks", "library"]);
});

test("movePlaylistTrack: sends the full reordered id list", async () => {
  const { plugin, requests, calls } = await setup({
    routes: {
      "/eapi/user/playlist": {
        code: 200, more: false,
        playlist: [{ id: 7, name: "Mine", trackCount: 4, specialType: 0, creator: { userId: 123, nickname: "Tester" } }],
      },
      "/eapi/v6/playlist/detail": { code: 200, playlist: { id: 7, trackIds: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] } },
      "/eapi/playlist/manipulate/tracks": { code: 200 },
    },
  });
  await plugin.movePlaylistTrack({ id: "7", from: 0, to: 2 });
  const update = requests.find(item => item.path === "/eapi/playlist/manipulate/tracks");
  assert.equal(update.payload.op, "update");
  assert.deepEqual(JSON.parse(update.payload.trackIds), ["2", "3", "1", "4"]);
  assert.equal(calls.invalidated.at(-1), "playlist/7");
});

test("movePlaylistTrack: rejects positions outside the playlist", async () => {
  const { plugin } = await setup({
    routes: {
      "/eapi/user/playlist": { code: 200, playlist: [{ id: 7, name: "Mine", specialType: 0, creator: { userId: 123 } }] },
      "/eapi/v6/playlist/detail": { code: 200, playlist: { trackIds: [{ id: 1 }, { id: 2 }] } },
    },
  });
  await assert.rejects(() => plugin.movePlaylistTrack({ id: "7", from: 0, to: 5 }), /歌曲位置无效/);
});

test("nowPlaying and scrobble split the start and play logs", async () => {
  const { plugin, requests } = await setup({
    settings: { scrobble: "true" },
    routes: { "/eapi/feedback/weblog": { code: 200 } },
  });
  const track = { source: "zero.netease", id: "5" };
  await plugin.nowPlaying({ track });
  await plugin.scrobble({ track, played: 120000 });
  const actions = requests.map(item => JSON.parse(item.payload.logs)[0].action);
  assert.deepEqual(actions, ["startplay", "play"]);
  const play = JSON.parse(requests[1].payload.logs)[0].json;
  assert.equal(play.time, 120);
});

test("scrobble without nowPlaying still submits both logs", async () => {
  const { plugin, requests } = await setup({
    settings: { scrobble: "true" },
    routes: { "/eapi/feedback/weblog": { code: 200 } },
  });
  await plugin.scrobble({ track: { source: "zero.netease", id: "6" }, played: 60000 });
  assert.deepEqual(requests.map(item => JSON.parse(item.payload.logs)[0].action), ["startplay", "play"]);
});

test("scrobble ignores other sources and disabled settings", async () => {
  const off = await setup({ settings: { scrobble: "false" }, routes: { "/eapi/feedback/weblog": { code: 200 } } });
  await off.plugin.scrobble({ track: { source: "zero.netease", id: "5" }, played: 60000 });
  assert.equal(off.requests.length, 0);

  const other = await setup({ settings: { scrobble: "true" }, routes: { "/eapi/feedback/weblog": { code: 200 } } });
  await other.plugin.scrobble({ track: { source: "local", id: "5" }, played: 60000 });
  assert.equal(other.requests.length, 0);
});

test("played: estimates the listen time from the track length", async () => {
  const { plugin, requests } = await setup({
    settings: { scrobble: "true" },
    routes: {
      "/eapi/v3/song/detail": { code: 200, songs: [{ id: 5, dt: 200000 }] },
      "/eapi/feedback/weblog": { code: 200 },
    },
  });
  await plugin.played({ id: "5" });
  const play = requests.find(item => item.path === "/eapi/feedback/weblog"
    && JSON.parse(item.payload.logs)[0].action === "play");
  assert.equal(JSON.parse(play.payload.logs)[0].json.time, 200);
});

test("testConnection: reports the account and never saves the probe session", async () => {
  const { plugin, store } = await setup({
    routes: { "/eapi/w/nuser/account/get": { code: 200, profile: { userId: 1, nickname: "Someone" } } },
  });
  const message = await plugin.testConnection({ settings: { server: "", cookie: "MUSIC_U=typed" } });
  assert.match(message, /Someone/);
  assert.deepEqual(store.get("cookies"), { MUSIC_U: "session" });
});

test("testConnection: works against a self-hosted API without saving", async () => {
  const { plugin, requests, store } = await setup({
    routes: { "/login/status": { data: { code: 200, profile: { userId: 2, nickname: "Server" } } } },
  });
  const message = await plugin.testConnection({ settings: { server: "http://127.0.0.1:3000" } });
  assert.equal(requests[0].path, "/login/status");
  assert.equal(message, "连接成功，当前账号：Server");
  assert.deepEqual(store.get("cookies"), { MUSIC_U: "session" });
});

test("testConnection: rejects an invalid API address before any request", async () => {
  const { plugin, requests } = await setup({});
  await assert.rejects(() => plugin.testConnection({ settings: { server: "127.0.0.1:3000" } }), /API 地址不正确/);
  assert.equal(requests.length, 0);
});

test("dislike: filters the track out of the next FM batch", async () => {
  let round = 0;
  const { plugin } = await setup({
    routes: {
      "/eapi/v1/radio/get": () => ({ code: 200, data: tracks(1 + round++, 2) }),
      "/eapi/radio/trash/get": { code: 404, message: "接口未找到！" },
    },
  });
  await plugin.dislike({ id: "2" });
  const batch = await plugin.station({ id: "personal-fm" });
  assert.deepEqual(batch.tracks.map(track => track.id), ["1"]);
});

test("track menu offers link and navigation actions", async () => {
  const { plugin } = await setup({});
  const track = { source: "zero.netease", id: "42", album: { id: "9" }, artists: [{ id: "3" }] };
  assert.deepEqual(plugin.trackMenu({ track }).map(item => item.id), ["copyLink", "openAlbum", "openArtist"]);
  assert.deepEqual(plugin.menuAction({ id: "copyLink", track }), { copy: "https://music.163.com/song?id=42" });
  assert.deepEqual(plugin.menuAction({ id: "openAlbum", track }), { open: { kind: "album", id: "9" } });
  assert.deepEqual(plugin.menuAction({ id: "openArtist", track }), { open: { kind: "artist", id: "3" } });
  assert.equal(plugin.trackMenu({ track: { source: "local", id: "1" } }).length, 0);
});

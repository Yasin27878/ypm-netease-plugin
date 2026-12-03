export const sid = value => String(value ?? "");

export function image(url) {
  return typeof url === "string" ? url.replace(/^http:\/\//, "https://") : undefined;
}

export function toArtist(a = {}) {
  return { id: sid(a.id), name: a.name || "", imageUrl: image(a.picUrl || a.img1v1Url || a.cover), following: a.followed };
}

const KINDS = {
  "专辑": "album", "录音室版": "album", "EP": "ep", "Single": "single", "单曲": "single",
  "精选集": "compilation", "合集": "compilation", "现场版": "album",
};

const isoDate = value => {
  const time = Number(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 10) : undefined;
};

export function toAlbum(a = {}) {
  const published = Number(a.publishTime);
  return {
    id: sid(a.id), name: a.name || "", imageUrl: image(a.picUrl || a.blurPicUrl),
    artists: (a.artists || (a.artist ? [a.artist] : [])).map(toArtist),
    released: published > 0 && Number.isFinite(published) ? new Date(published).toISOString().slice(0, 10) : undefined,
    kind: KINDS[a.type] || KINDS[a.subType] || undefined,
    trackCount: a.size ?? a.songCount, saved: a.isSub, added: isoDate(a.subTime),
    copyright: a.company || undefined,
  };
}

export function toTrack(t = {}, privilege = t.privilege) {
  const a = t.al || t.album || {};
  const cloud = t.cs || privilege?.cs;
  return {
    id: sid(t.id), name: t.name || "",
    artists: (t.ar || t.artists || []).map(toArtist), album: toAlbum(a),
    duration: t.dt ?? t.duration ?? 0, url: `https://music.163.com/song?id=${sid(t.id)}`,
    // A fee alone does not determine playability: the account may have VIP rights.
    unavailable: !cloud && (Number(t.st) < 0 || Number(privilege?.st) < 0 ||
      (privilege?.pl === 0 && privilege?.cs !== true)),
  };
}

export function mapTracks(tracks = [], privileges = []) {
  const byId = new Map(privileges.map(p => [sid(p.id), p]));
  return tracks.map(t => toTrack(t, byId.get(sid(t.id)) || t.privilege));
}

export function toPlaylist(p = {}, uid = "") {
  const mine = Boolean(uid && sid(p.creator?.userId) === sid(uid));
  return {
    id: sid(p.id), name: p.name || "", imageUrl: image(p.coverImgUrl || p.picUrl),
    description: p.description || "", subtitle: p.copywriter || undefined,
    owner: p.creator?.nickname || p.copywriter,
    trackCount: p.trackCount ?? p.trackNumber ?? p.tracks?.length,
    plays: p.playCount, mine, fixed: mine && p.specialType === 5,
    saved: !mine && Boolean(p.subscribed),
  };
}

export function toAccount(p) {
  return p ? { id: sid(p.userId), name: p.nickname || "", imageUrl: image(p.avatarUrl) } : null;
}

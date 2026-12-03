// Lyric parsing for YesPlayMusic 3.x.
// The app prefers `lines` when present and uses `words` for word-by-word
// highlighting, so YRC (NetEase's karaoke format) is converted into that shape
// with plain LRC as the fallback.

const LRC_TIME = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const YRC_HEAD = /^\[(\d+),(\d+)(?:,(-?\d+))?\]/;
const YRC_WORD = /\((\d+),(\d+),(-?\d+)\)([^()]*)/g;

const fraction = value => (value ? Number(`0.${String(value).padEnd(3, "0")}`) : 0);

// Plain LRC: "[00:12.34]text", possibly several timestamps per line.
export function parseLrc(text = "") {
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const stamps = [...raw.matchAll(LRC_TIME)];
    if (!stamps.length) continue;
    const body = raw.replace(LRC_TIME, "").trim();
    if (!body) continue;
    for (const stamp of stamps) {
      const start = Math.round((Number(stamp[1]) * 60 + Number(stamp[2]) + fraction(stamp[3])) * 1000);
      lines.push({ start, text: body });
    }
  }
  return lines.sort((a, b) => a.start - b.start);
}

// YRC: "[lineStart,lineDuration,0](wordStart,wordDuration,0)word…"
export function parseYrc(text = "") {
  const lines = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const head = raw.match(YRC_HEAD);
    if (!head) continue;
    const start = Number(head[1]);
    const duration = Number(head[2]);
    const content = raw.slice(head[0].length);
    const words = [];
    YRC_WORD.lastIndex = 0;
    let match;
    while ((match = YRC_WORD.exec(content))) {
      if (!match[4]) continue;
      words.push({
        start: Number(match[1]),
        end: Number(match[1]) + Number(match[2]),
        text: match[4],
      });
    }
    const line = words.map(word => word.text).join("").trim();
    if (!line) continue;
    lines.push({
      start, end: duration > 0 ? start + duration : undefined, text: line,
      words: words.length ? words : undefined,
    });
  }
  return lines.sort((a, b) => a.start - b.start);
}

// Attach translations to the closest line. NetEase timestamps sometimes differ
// by a few hundred milliseconds between the original and translated lyrics.
function attach(lines, translations) {
  if (!translations.length || !lines.length) return lines;
  const used = new Set();
  for (const line of lines) {
    let best = null;
    let distance = Infinity;
    for (const candidate of translations) {
      if (used.has(candidate)) continue;
      const delta = Math.abs(candidate.start - line.start);
      if (delta < distance && delta <= 1200) {
        distance = delta;
        best = candidate;
      }
    }
    if (best) {
      used.add(best);
      line.translation = best.text;
    }
  }
  return lines;
}

function withEnds(lines) {
  return lines.map((line, index) => ({
    ...line,
    end: line.end ?? lines[index + 1]?.start,
  }));
}

// Builds the `Lyrics` payload. Prefers word-level YRC; falls back to LRC lines.
export function buildLyrics({ lrc = "", translation = "", yrc = "", yrcTranslation = "" } = {}) {
  const plain = parseLrc(lrc);
  const translated = parseLrc(translation);
  const karaoke = parseYrc(yrc);
  const karaokeTranslated = parseYrc(yrcTranslation);

  let lines;
  if (karaoke.length) {
    lines = attach(karaoke, karaokeTranslated.length ? karaokeTranslated : translated);
  } else {
    lines = attach(withEnds(plain), translated);
  }
  // Some songs have translations without any original timestamps to match.
  if (!lines.length && translated.length) lines = withEnds(translated).map(({ start, end, text }) => ({ start, end, text }));

  return {
    lrc: lrc || plain.map(line => `[${timeTag(line.start)}]${line.text}`).join("\n"),
    translation: translation || karaokeTranslated.map(line => `[${timeTag(line.start)}]${line.text}`).join("\n"),
    lines: lines.length ? lines : undefined,
  };
}

function timeTag(ms = 0) {
  const total = Math.max(0, Math.round(ms));
  const minutes = String(Math.floor(total / 60000)).padStart(2, "0");
  const seconds = String(Math.floor((total % 60000) / 1000)).padStart(2, "0");
  const centis = String(Math.floor((total % 1000) / 10)).padStart(2, "0");
  return `${minutes}:${seconds}.${centis}`;
}

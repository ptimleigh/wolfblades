// Loads the book + wiki and answers the question the whole app is built around:
// "given where this reader is, what are they allowed to know?"
import { get, set, posVal } from "./store.js";

export const norm = (s) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const TYPES = {
  character: "Characters", demon: "Demons", place: "Places", group: "Groups",
  term: "Terms & tools",
};

export const book = { chapters: [] };
export const wiki = { entries: [], timeline: [], chapters: {}, byId: new Map() };
let aliasMap = new Map(), linkRx = null;

export async function load() {
  const [b, w] = await Promise.all([
    fetch("data/book.json").then((r) => r.json()),
    fetch("data/wiki.json").then((r) => r.json()),
  ]);
  book.chapters = b.chapters;
  Object.assign(wiki, w);
  wiki.byId = new Map(w.entries.map((e) => [e.id, e]));
  for (const e of w.entries) for (const a of e.aliases) aliasMap.set(norm(a), e);
  const alts = [...aliasMap.keys()].sort((a, b) => b.length - a.length).map(reEsc);
  linkRx = new RegExp("(?<![\\w'])(?:" + alts.join("|") + ")(?!\\w)", "g");
  book.audio = await fetch("data/audio.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));   // recorded clips (optional)
}

/** Split a paragraph into sentences. Keeps closing quotes with their sentence and does not
 *  split inside a quote that continues ("I'm sorry," she said.). Used by Focus mode AND narration
 *  so the two stay in step. */
export function splitSentences(text) {
  const parts = text.split(/(?<=[.!?\u2026]["\u201d\u2019')\]_]*)\s+(?=["\u201c\u2018'(_]*[A-Z\u201c])/);
  return parts.map((x) => x.trim()).filter(Boolean);
}

export const chapter = (n) => book.chapters.find((c) => c.n === n); book.chapters.find((c) => c.n === n);

/* ---------- spoiler gating ---------- */
const unlocked = (ch, p) => !get().shield || posVal(ch, p) <= posVal(get().frontier.ch, get().frontier.p);
export const layerVisible = (l) => unlocked(l.ch, l.p);
export const visibleLayers = (e) => e.layers.filter(layerVisible);
export const entryVisible = (e) => layerVisible(e.layers[0]);
export const timelineVisible = (t) => unlocked(t.ch, t.p);

/** Move the "reached" marker forward (never back). */
export function advance(ch, p) {
  const f = get().frontier;
  if (posVal(ch, p) > posVal(f.ch, f.p)) set({ frontier: { ch, p } });
}

/* ---------- linking terms inside the text ---------- */
/** Returns HTML for a paragraph with every mention of a known term linked.
 *  `seen` is a Set shared across the chapter: the first mention is styled strongly, repeats lightly.
 *  Only entries already introduced by this paragraph are linked, so a link never points at a locked entry. */
// Italics are written _like this_ in the chapter files. Swap the markers for private-use characters (same
// length, so positions line up and "_" doesn't count as a word character), then to <em> after escaping.
const EM_RX = /(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g;
const markEm = (s) => s.replace(EM_RX, "\uE000$1\uE001");
const emHtml = (s) => s.replace(/\uE000/g, "<em>").replace(/\uE001/g, "</em>");
export const stripEm = (s) => s.replace(EM_RX, "$1");

export function linkParagraph(text, ch, p, seen) {
  text = markEm(text);
  if (get().terms === "off") return emHtml(esc(text));     // "Off" = plain text, no help links at all
  const t = norm(text);
  let out = "", last = 0, m;
  linkRx.lastIndex = 0;
  while ((m = linkRx.exec(t))) {
    const e = aliasMap.get(m[0]);
    const first = e.layers[0];
    const live = posVal(first.ch, first.p) <= posVal(ch, p);
    if (!live) continue;
    const repeat = seen.has(e.id);
    seen.add(e.id);
    // A button is an atomic inline, so browsers may wrap right before or after it: “ / Neil   or   HQ / ,
    // Keep an adjoining opening quote and trailing punctuation attached in a no-wrap span.
    let pre = text.slice(last, m.index), q = "";
    if (/["“‘'(\[]$/.test(pre)) { q = pre.slice(-1); pre = pre.slice(0, -1); }
    const end = m.index + m[0].length;
    const post = (/^[,.;:!?\u2026\u201d\u2019"')\]]+/.exec(text.slice(end)) || [""])[0];
    const btn = `<button class="term${repeat ? " repeat" : ""}" type="button"${repeat ? ' tabindex="-1"' : ""} data-entry="${e.id}">${esc(text.slice(m.index, end))}</button>`;
    out += esc(pre) + (q || post ? `<span class="nb">${esc(q)}${btn}${esc(post)}</span>` : btn);
    last = end + post.length;
    linkRx.lastIndex = last;
  }
  return emHtml(out + esc(text.slice(last)));
}

/** Entries mentioned in a chapter that the reader has already met. */
export function entriesInChapter(n) {
  const c = chapter(n), found = new Map();
  c.blocks.forEach((b, i) => {
    if (b.t !== "p") return;
    const t = norm(markEm(b.x)); let m; linkRx.lastIndex = 0;
    while ((m = linkRx.exec(t))) {
      const e = aliasMap.get(m[0]);
      if (!found.has(e.id) && posVal(e.layers[0].ch, e.layers[0].p) <= posVal(n, i)) found.set(e.id, e);
    }
  });
  return [...found.values()].filter(entryVisible);
}

/* ---------- narration text ---------- */
/** What the voice should be fed for an entry's name: the hand-written `say` if there is one,
 *  otherwise the displayed respelling (so the voice and the guide can never disagree). */
export function spokenForm(e) {
  // Hyphens make speech engines pause between syllables ("Shah... been"), so the voice gets the
  // respelling run together ("Shahbeen"). The hyphenated form stays on screen for readers.
  const join = (s) => s.replace(/(\w)-(?=\w)/g, "$1");
  if (e.say) return join(e.say);
  if (e.pron && !/[\s,]/.test(e.pron)) { const p = join(e.pron.toLowerCase()); return p[0].toUpperCase() + p.slice(1); }
  return e.aliases[0];
}

let pronRules = null;
export function narrationText(raw) {
  if (!pronRules) {
    pronRules = wiki.entries.map((e) => {
      const sp = spokenForm(e);
      // A multi-word respelling (e.g. "Tohu, Bohu, and Bala'") replaces the whole phrase;
      // otherwise it replaces the single-word name only (so "King Azirashem" keeps its "King").
      const target = /[\s,]/.test(sp) ? e.aliases[0] : (e.aliases.find((x) => !/\s/.test(x)) || e.aliases[0]);
      return sp === target ? null : [new RegExp("(?<![\\w'])" + reEsc(norm(target)) + "(?!\\w)", "g"), sp];
    }).filter(Boolean);
  }
  let t = norm(stripEm(raw)).replace(/\*{2,}ing/g, "bleeping").replace(/\*{2,}/g, "bleep").replace(/[★☆]{2,}/g, (m) => `${[...m].filter((c) => c === "★").length} out of ${m.length} stars`).replace(/\s*\n\s*/g, " ");
  if (get().pron) for (const [rx, say] of pronRules) t = t.replace(rx, say);
  return t;
}

// Persistent reader state (localStorage). Everything the app "knows" about the reader lives here.
const KEY = "wb.v1";
const defaults = {
  theme: "lamplight",       // lamplight | parchment | night
  font: "serif",            // serif | sans
  size: 1.14,               // rem
  shield: true,             // spoiler shield: only reveal what the reader has reached
  journal: false,           // journal mode: the reader looks like a handwritten, lined journal
  terms: "all",             // underline names: all | first | off (all mentions stay tappable)
  frontier: { ch: 0, p: 0 },// furthest point reached in the book
  last: { ch: 1, p: 0 },    // where to resume reading
  bookmarks: [],            // [{ ch, p, h }]  h = paragraph fingerprint, so a bookmark survives edits
  tour: false,              // first-run walkthrough completed
  recorded: true,           // use recorded narration where available
  rate: 1, voice: "", pron: true, autoadvance: true, autoscroll: true,
};
let state;
try { state = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { state = { ...defaults }; }
const subs = new Set();

export const get = () => state;
export function set(patch) {
  state = { ...state, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  subs.forEach((f) => f(state));
}
export const subscribe = (f) => (subs.add(f), () => subs.delete(f));
export const posVal = (ch, p) => ch * 100000 + p;

export function applyAppearance() {
  const r = document.documentElement;
  r.dataset.theme = state.theme === "lamplight" ? "" : state.theme;
  r.dataset.font = state.font;
  r.dataset.terms = state.terms;
  r.dataset.journal = state.journal ? "on" : "";
  r.style.setProperty("--read-size", state.size + "rem");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = { lamplight: "#14110d", parchment: "#f4ebd8", night: "#000000" }[state.theme];
}

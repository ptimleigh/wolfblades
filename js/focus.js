// Focus mode: one sentence at a time. Tap / swipe / arrow keys to move.
// Spoiler-aware (a sentence only unlocks wiki facts once its paragraph is complete),
// term links still work, and it stays in step with the narrator.
import { get, set } from "./store.js";
import { chapter, linkParagraph, advance, splitSentences } from "./data.js";
import * as A from "./audio.js";

const el = document.getElementById("focus");
const card = el.querySelector(".f-card");
const bar = el.querySelector(".f-bar i");
const count = el.querySelector(".f-count");
const playBtn = el.querySelector("#fl-play");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let st = null;           // { n, items, i }
let deps = {};
export const init = (d) => (deps = d);
export const isOpen = () => !el.hidden;
export const current = () => (st ? st.n : 0);
export const focusCard = () => card.focus({ preventScroll: true });

function build(n) {
  const c = chapter(n), seen = new Set(), out = [{ type: "title" }];
  c.blocks.forEach((b, i) => {
    if (i === 0 && b.t === "h") return;
    if (b.t === "br") out.push({ type: "br", p: i });
    else if (b.t === "h") out.push({ type: "head", p: i, text: b.x });
    else {
      const ss = splitSentences(b.x);
      ss.forEach((s, k) => out.push({ type: "s", p: i, k, last: k === ss.length - 1, html: linkParagraph(s, n, i, seen) }));
    }
  });
  out.push({ type: "end", p: c.blocks.length - 1 });
  return out;
}

export function open(n) {
  const items = build(n);
  let i = 0;
  const last = get().last;
  if (last.ch === n && last.p > 1) { const f = items.findIndex((x) => x.p >= last.p); if (f > 0) i = f; }
  st = { n, items, i };
  el.hidden = false;
  document.body.style.overflow = "hidden";
  show(i, { seek: false });
  syncPlay(A.status());
  card.focus({ preventScroll: true });
}

export function close() {
  if (el.hidden) return;
  el.hidden = true; st = null;
  document.body.style.overflow = "";
}

function paint() {
  const it = st.items[st.i], c = chapter(st.n);
  card.className = "f-card f-" + it.type;
  if (it.type === "title") {
    card.innerHTML = `<div class="f-kicker">Chapter ${st.n}</div><h1>${esc(c.title)}</h1><p class="f-hint">Tap, swipe or press space to read one sentence at a time</p>`;
  } else if (it.type === "s") {
    card.innerHTML = `<p class="f-sentence" data-i="${it.p}">${it.html}</p>`;
  } else if (it.type === "br") {
    card.innerHTML = `<div class="f-ornament" aria-label="Scene break">◆ ◆ ◆</div>`;
  } else if (it.type === "head") {
    card.innerHTML = `<h2>${esc(it.text)}</h2>`;
  } else {
    const next = chapter(st.n + 1);
    card.innerHTML = `<div class="f-kicker">End of chapter ${st.n}</div>` +
      (next ? `<p><a class="btn" href="#/read/${next.n}/focus">${esc(next.title)} →</a></p>` : `<p class="muted">More chapters coming…</p>`);
  }
  const total = st.items.length - 1;
  bar.style.width = `${(st.i / total) * 100}%`;
  count.textContent = `${st.i} / ${total}`;
  el.querySelector("#fl-prev").disabled = st.i === 0;
  el.querySelector("#fl-next").disabled = st.i === total;
}

function show(i, { seek = true } = {}) {
  if (!st) return;
  i = Math.max(0, Math.min(st.items.length - 1, i));
  st.i = i;
  const it = st.items[i];
  paint();
  // Spoiler shield: a sentence mid-paragraph must not unlock facts from the rest of that paragraph.
  if (it.type === "s") advance(st.n, it.last ? it.p : it.p - 1);
  else if (it.p != null) advance(st.n, it.p);
  if (it.p != null) set({ last: { ch: st.n, p: it.p } });
  if (seek && it.type === "s") {
    const s = A.status();
    if (s.ch === st.n && s.state !== "stopped") A.jumpToBlock(it.p, it.k);
  }
}

const step = (d) => show(st.i + d);

function syncPlay(s) {
  if (!st) return;
  const playing = s.ch === st.n && s.state === "playing";
  playBtn.textContent = playing ? "⏸" : "▶";
  playBtn.setAttribute("aria-label", playing ? "Pause narration" : "Listen from here");
}

playBtn.addEventListener("click", () => {
  const s = A.status();
  if (s.ch === st.n && s.state !== "stopped") return A.toggle();
  let it = st.items[st.i];
  if (it.type !== "s") it = st.items.slice(st.i).find((x) => x.type === "s") || st.items.find((x) => x.type === "s");
  deps.startListening(st.n, it.p, it.k);
});
el.querySelector("#fl-prev").addEventListener("click", () => step(-1));
el.querySelector("#fl-next").addEventListener("click", () => step(1));
el.querySelector("#fl-close").addEventListener("click", () => { location.hash = `#/read/${st.n}`; });

// Tap zones + swipes
let t0 = null;
card.parentElement.addEventListener("pointerdown", (e) => { t0 = { x: e.clientX, y: e.clientY, t: e.target }; });
card.parentElement.addEventListener("pointerup", (e) => {
  if (!t0 || !st) return;
  const dx = e.clientX - t0.x, dy = e.clientY - t0.y, target = t0.t; t0 = null;
  if (Math.abs(dx) > 45 || Math.abs(dy) > 45) {
    const d = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    return step(d < 0 ? 1 : -1);
  }
  if (target.closest("button, a, select")) return;
  const r = card.parentElement.getBoundingClientRect();
  step(e.clientX - r.left < r.width * 0.33 ? -1 : 1);
});
document.addEventListener("keydown", (e) => {
  if (!st || el.hidden || !document.getElementById("sheet").hidden) return;
  if (e.key === "Escape") { location.hash = `#/read/${st.n}`; return; }
  if (e.target.closest?.("button, a, select, input")) return;
  if ([" ", "ArrowRight", "ArrowDown", "PageDown", "Enter"].includes(e.key)) { e.preventDefault(); step(1); }
  else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); step(-1); }
});

// Follow the narrator
A.on("sentence", (n, p, s) => {
  if (!st || st.n !== n) return;
  const idx = st.items.findIndex((x) => x.type === "s" && x.p === p && x.k === s);
  if (idx >= 0 && idx !== st.i) show(idx, { seek: false });
});
A.on("state", syncPlay);

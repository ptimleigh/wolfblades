import * as store from "./store.js";
import { get, set } from "./store.js";
import * as D from "./data.js";
import { book, wiki, TYPES, chapter, linkParagraph, entryVisible, visibleLayers, advance, entriesInChapter, timelineVisible } from "./data.js";
import * as A from "./audio.js";
import * as F from "./focus.js";
import * as Tour from "./tour.js";
import * as PDF from "./pdf.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const view = $("#view");
const ctx = { readerCh: 0, observer: null, topIndex: 0 };

/* ---------------- bottom sheet ---------------- */
const sheet = $("#sheet"), sheetBody = $("#sheet-body");
let sheetReturn = null;
function openSheet(html) {
  sheetReturn = sheetReturn || document.activeElement;
  sheetBody.innerHTML = html; sheet.hidden = false;
  $(".sheet-panel", sheet).focus(); $(".sheet-panel", sheet).scrollTop = 0;
}
function closeSheet() {
  if (sheet.hidden) return;
  sheet.hidden = true; if (F.isOpen()) F.focusCard(); else sheetReturn?.focus?.(); sheetReturn = null;
}
sheet.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

function entrySheet(id) {
  const e = wiki.byId.get(id);
  if (!e || !entryVisible(e)) return;
  const rel = (e.see || []).map((s) => wiki.byId.get(s)).filter((x) => x && entryVisible(x));
  openSheet(`
    <div class="type-tag">${TYPES[e.type]}</div>
    <h2 id="sheet-title">${esc(e.name)}</h2>
    ${e.pron ? `<div class="pron muted"><em>${esc(e.pron)}</em> ${(A.ttsSupported || book.audio?.names?.[e.id]) ? `<button class="chip-btn" data-say="${e.id}" aria-label="Hear how to say ${esc(e.name)}">▶ Hear</button>` : ""}</div>` : ""}
    ${visibleLayers(e).map((l) => `<div class="layer">${esc(l.text)}</div>`).join("")}
    ${e.learn ? `<p class="small"><a href="${e.learn}" target="_blank" rel="noopener noreferrer">Real-world background (Wikipedia) ↗</a></p>` : ""}
    ${rel.length ? `<p class="small muted">Related</p><div class="related">${rel.map((r) => `<button class="chip-btn" data-entry="${r.id}">${esc(r.name)}</button>`).join("")}</div>` : ""}
    <p><a class="btn small ghost" href="#/wiki/${e.id}" data-close>Open in wiki</a></p>`);
}
document.addEventListener("click", (ev) => {
  const say = ev.target.closest("[data-say]");
  if (say) { const e = wiki.byId.get(say.dataset.say); if (e) sayName(e); return; }
  const bm = ev.target.closest("[data-bm]");
  if (bm) { toggleBookmark(Number(bm.dataset.ch), Number(bm.dataset.bm)); paraSheet(Number(bm.dataset.ch), Number(bm.dataset.bm)); return; }
  const act = ev.target.closest("[data-act]");
  if (act) { paraAction(act.dataset.act, Number(act.dataset.ch), Number(act.dataset.p)); return; }
  const t = ev.target.closest("[data-entry]");
  if (!t) {   // tap on plain paragraph text: choose it as your place
    const p = ctx.readerCh && ev.target.closest(".prose p[data-i]");
    if (p && !ev.target.closest("a, button, summary") && !String(getSelection()).trim()) paraSheet(ctx.readerCh, Number(p.dataset.i));
    return;
  }
  const para = t.closest("[data-i]");
  if (para && ctx.readerCh) advance(ctx.readerCh, Number(para.dataset.i));
  entrySheet(t.dataset.entry);
});

/* ---------------- bookmarks & "start from here" ---------------- */
const findBm = (ch, p) => get().bookmarks.findIndex((b) => b.ch === ch && b.p === p);
function toggleBookmark(ch, p) {
  const list = get().bookmarks.slice(), k = findBm(ch, p);
  if (k >= 0) list.splice(k, 1); else list.push({ ch, p, h: chapter(ch).blocks[p].h });
  set({ bookmarks: list.sort((a, b) => a.ch - b.ch || a.p - b.p) });
  view.querySelector(`.prose [data-i="${p}"]`)?.classList.toggle("bm", k < 0);
}
/** Resolve a bookmark to its current paragraph (follows the text if paragraphs were added or removed above it). */
function bmResolve(b) {
  const c = chapter(b.ch); if (!c) return null;
  if (c.blocks[b.p]?.h === b.h) return b.p;
  const j = c.blocks.findIndex((x) => x.h === b.h);
  return j >= 0 ? j : c.blocks[b.p] ? b.p : null;
}
const snippet = (ch, p, n = 110) => { const t = chapter(ch).blocks[p].x.replace(/\s+/g, " "); return t.length > n ? t.slice(0, n).replace(/\s\S*$/, "") + "…" : t; };
function paraSheet(ch, p) {
  const marked = findBm(ch, p) >= 0;
  openSheet(`<div class="type-tag">Chapter ${ch}</div><h2 id="sheet-title">From here</h2>
    <p class="muted small">“${esc(snippet(ch, p))}”</p>
    <div class="col">
      <button class="btn" data-act="listen" data-ch="${ch}" data-p="${p}">▶ Listen from here</button>
      <button class="btn ghost" data-act="focus" data-ch="${ch}" data-p="${p}">Read sentence by sentence from here</button>
      <button class="btn ghost" data-bm="${p}" data-ch="${ch}">${marked ? "🔖 Remove bookmark" : "🔖 Bookmark this paragraph"}</button>
      <button class="btn ghost" data-act="place" data-ch="${ch}" data-p="${p}">This is where I am</button>
    </div>`);
}
function paraAction(act, ch, p) {
  sheetReturn = null; closeSheet();
  if (act === "listen") { set({ last: { ch, p } }); startListening(ch, p); }
  else if (act === "focus") { set({ last: { ch, p } }); location.hash = `#/read/${ch}/focus`; }
  else if (act === "place") { set({ last: { ch, p } }); advance(ch, p); }
}
function goBookmark(ch, p) { set({ last: { ch, p } }); if (location.hash === `#/read/${ch}`) route(); else location.hash = `#/read/${ch}`; }

/* ---------------- printable PDF ---------------- */
function pdfSheet() {
  const o = { chapters: book.chapters.map((c) => c.n), paper: PDF.paperGuess(), layout: "pages", sides: "double" };
  const radio = (name, opts) => opts.map(([v, label]) => `<label class="opt"><input type="radio" name="pdf-${name}" value="${v}" ${o[name] === v ? "checked" : ""}> ${label}</label>`).join("");
  openSheet(`<h2 id="sheet-title">Printable PDF</h2>
    <p class="muted small">Makes a book-style PDF on your device, nothing is uploaded.</p>
    <fieldset class="pdf-f"><legend>Chapters</legend>
      ${book.chapters.map((c) => `<label class="opt"><input type="checkbox" name="pdf-ch" value="${c.n}" checked> ${c.n}. ${esc(c.title)}</label>`).join("")}</fieldset>
    <fieldset class="pdf-f"><legend>Paper</legend>${radio("paper", [["letter", "Letter"], ["a4", "A4"]])}</fieldset>
    <fieldset class="pdf-f"><legend>Layout</legend>${radio("layout", [["pages", "Pages in order"], ["booklet", "Folded booklet"]])}
      <p class="muted small" id="pdf-lay"></p></fieldset>
    <fieldset class="pdf-f" id="pdf-sides"><legend>Printing</legend>${radio("sides", [["double", "Both sides"], ["single", "One side"]])}</fieldset>
    <div class="col"><button class="btn" id="pdf-go">Create PDF</button></div>
    <p class="small muted" id="pdf-msg" role="status"></p>`);
  const q = (s) => sheetBody.querySelector(s), qa = (s) => [...sheetBody.querySelectorAll(s)];
  const sync = () => {
    o.chapters = qa('[name="pdf-ch"]:checked').map((i) => Number(i.value));
    for (const k of ["paper", "layout", "sides"]) o[k] = q(`[name="pdf-${k}"]:checked`)?.value || o[k];
    const bk = o.layout === "booklet";
    q("#pdf-sides").hidden = bk;
    q("#pdf-lay").textContent = bk
      ? "Two book pages per sheet, ordered so the sheets nest. Print double-sided, flipping on the short edge, then fold the stack in half."
      : o.sides === "double" ? "Chapters start on right-hand pages, with margins for the binding." : "Plain pages, one side only.";
    q("#pdf-go").disabled = !o.chapters.length;
  };
  sheetBody.addEventListener("change", sync); sync();
  q("#pdf-go").onclick = async () => {
    const msg = q("#pdf-msg"), btn = q("#pdf-go");
    btn.disabled = true; msg.textContent = "Making your PDF…";
    try {
      const r = await PDF.buildPdf(o);
      const sel = o.chapters.slice().sort((a, b) => a - b);
      const name = `Wolfblades - ${sel.length === 1 ? "Chapter " + sel[0] : "Chapters " + sel[0] + "-" + sel[sel.length - 1]}${o.layout === "booklet" ? " (booklet)" : ""}.pdf`;
      const url = URL.createObjectURL(new Blob([r.bytes], { type: "application/pdf" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      msg.textContent = o.layout === "booklet"
        ? `Done: ${r.pages} book pages on ${r.sheets} sheets (${r.sheets * 2} printed sides). Print double-sided, flip on the short edge, fold in half.`
        : `Done: ${r.pages} pages.`;
    } catch (e) { msg.textContent = e.message || "Something went wrong making the PDF."; }
    btn.disabled = !o.chapters.length;
  };
}

/* ---------------- helpers ---------------- */
const mins = (w) => Math.max(1, Math.round(w / 200));
const readState = (n) => { const f = get().frontier; return n < f.ch ? "read" : n === f.ch ? "reading" : ""; };
const chapterTitle = (c) => `<span class="num">Chapter ${c.n}</span><span class="ttl">${esc(c.title)}</span>`;

function guardJump(n) {
  const f = get().frontier;
  if (!get().shield || n <= f.ch + 1) return true;
  return confirm(`Jump ahead to Chapter ${n}?\n\nThe wiki and timeline will unlock everything up to there, which may spoil earlier chapters you haven't read. (You can change this in Settings.)`);
}

/* ---------------- views ---------------- */
function bmList() {
  const items = get().bookmarks.map((b) => ({ ch: b.ch, p: bmResolve(b) })).filter((b) => b.p != null);
  if (!items.length) return "";
  return `<h2>Bookmarks</h2><ul class="plain bm-list">${items.map((b) => `<li><button class="bm-go" data-gob="${b.p}" data-ch="${b.ch}"><span class="num">Chapter ${b.ch}</span><span class="ttl">${esc(snippet(b.ch, b.p, 90))}</span></button><button class="chip-btn" data-rmb="${b.p}" data-ch="${b.ch}" aria-label="Remove bookmark">✕</button></li>`).join("")}</ul>`;
}
function homeView() {
  const f = get().frontier, last = get().last, lc = chapter(last.ch) || chapter(1);
  const recent = f.ch ? wiki.entries.filter(entryVisible)
    .sort((a, b) => (b.layers[0].ch * 1e5 + b.layers[0].p) - (a.layers[0].ch * 1e5 + a.layers[0].p)).slice(0, 6) : [];
  view.className = "";
  view.innerHTML = `
  <header class="hero">
    <div class="eyebrow">A work in progress</div>
    <h1>Wolfblades</h1>
    <div class="byline">by Jacob Leigh</div>
    <p>Read it. Listen to it. And never lose the thread: the companion wiki only knows what you’ve read.</p>
  </header>
  <div class="card">
    <h2>${f.ch ? "Continue" : "Begin"}</h2>
    <p class="muted">${f.ch ? `Chapter ${lc.n}: ${esc(lc.title)}` : "Chapter 1: " + esc(chapter(1).title)}</p>
    <div class="row">
      <a class="btn" href="#/read/${f.ch ? lc.n : 1}">${f.ch ? "Resume reading" : "Start reading"}</a>
      <button class="btn ghost" id="home-listen">▶ Listen</button>
    </div>
    ${A.ttsSupported ? "" : `<p class="small muted">This browser has no built-in narration voice.</p>`}
  </div>
  <h2>Chapters</h2>
  <ul class="chapter-list">${book.chapters.map((c) => `<li><a href="#/read/${c.n}">${chapterTitle(c)}
    <span class="pill ${readState(c.n) === "reading" ? "on" : ""}">${readState(c.n) || mins(c.words) + " min"}</span></a></li>`).join("")}
    <li><span class="num" style="display:inline-block;padding:.8rem .2rem;color:var(--muted)">More chapters coming…</span></li></ul>
  <p><button class="chip-btn" id="home-pdf">⬇ Printable PDF</button></p>
  ${bmList()}
  ${recent.length ? `<h2>Recently discovered</h2><div class="related">${recent.map((e) => `<a class="chip-btn" href="#/wiki/${e.id}">${esc(e.name)}</a>`).join("")}</div>` : ""}
  <div class="notice">${get().shield ? "Spoiler shield is <strong>on</strong>: the wiki and timeline only reveal what you’ve reached." : "Spoiler shield is <strong>off</strong>: the wiki shows everything."}
    <a href="#/settings">Change</a></div>`;
  view.querySelectorAll("[data-gob]").forEach((b) => (b.onclick = () => goBookmark(Number(b.dataset.ch), Number(b.dataset.gob))));
  view.querySelectorAll("[data-rmb]").forEach((b) => (b.onclick = () => { toggleBookmark(Number(b.dataset.ch), Number(b.dataset.rmb)); homeView(); }));
  $("#home-pdf").onclick = pdfSheet;
  $("#home-listen").onclick = () => startListening(f.ch ? lc.n : 1, f.ch && last.ch === lc.n ? last.p : 0);
}

function readerView(n, startP) {
  const c = chapter(n);
  if (!c) { location.hash = "#/"; return; }
  ctx.readerCh = n;
  view.className = "";
  const seen = new Set();
  const body = c.blocks.map((b, i) => {
    if (i === 0 && b.t === "h") return "";
    if (b.t === "br") return `<hr data-i="${i}" aria-label="Scene break">`;
    if (b.t === "h") return `<h2 data-i="${i}">${esc(b.x)}</h2>`;
    const cls = findBm(n, i) >= 0 ? ' class="bm"' : "";
    return `<p data-i="${i}"${cls}>${linkParagraph(b.x, n, i, seen)}</p>`;
  }).join("");
  const prev = chapter(n - 1), next = chapter(n + 1);
  view.innerHTML = `
  <div class="reader-top">
    <a class="chip-btn" href="#/" aria-label="All chapters">☰</a>
    <span class="spacer"></span>
    ${get().journal && prev && wiki.chapters[prev.n] ? `<button class="chip-btn" id="rd-prev">Previously</button>` : ""}
    <button class="chip-btn" id="rd-cast">In this chapter</button>
    <button class="chip-btn" id="rd-focus">Focus</button>
    <button class="chip-btn" id="rd-aa" aria-label="Text settings">Aa</button>
    <button class="chip-btn" id="rd-listen" aria-pressed="false">▶ Listen</button>
  </div>
  <div class="paper${get().journal ? " paged" : ""}">
  <button class="pgzone l" id="pz-l" aria-label="Previous page" tabindex="-1"></button><button class="pgzone r" id="pz-r" aria-label="Next page" tabindex="-1"></button>
  <div class="pgview"><div class="pgsheet">
  <header class="chapter-head"><div class="kicker">Chapter ${n}</div><h1>${esc(c.title)}</h1></header>
  ${prev && wiki.chapters[prev.n] ? `<details class="previously"><summary>Previously</summary><p>${esc(wiki.chapters[prev.n].summary)}</p></details>` : ""}
  <article class="prose">${body}</article>
  </div></div>
  <div class="pgfoot"><button class="chip-btn" id="pg-prev" aria-label="Previous page">‹</button><span id="pg-no" aria-live="polite"></span><button class="chip-btn" id="pg-next" aria-label="Next page">›</button></div>
  </div>
  <nav class="chapter-nav">
    ${prev ? `<a class="btn ghost" href="#/read/${prev.n}">← ${esc(prev.title)}</a>` : "<span></span>"}
    ${next ? `<a class="btn" href="#/read/${next.n}">${esc(next.title)} →</a>` : `<span class="muted small">More chapters coming…</span>`}
  </nav>`;

  ctx.observer?.disconnect(); ctx.pager = null;
  const target = startP ?? (get().last.ch === n ? get().last.p : 0);
  ctx.topIndex = target || 0;
  if (get().journal) setupPager(n, target || 0);
  else {
    // Track reading position: advances the spoiler frontier as paragraphs scroll into view.
    let maxSeen = -1, timer;
    ctx.observer = new IntersectionObserver((entries) => {
      const vis = entries.filter((x) => x.isIntersecting).map((x) => Number(x.target.dataset.i));
      if (vis.length) { maxSeen = Math.max(maxSeen, ...vis); ctx.topIndex = Math.min(...vis); }
      clearTimeout(timer);
      timer = setTimeout(() => { if (maxSeen >= 0) { advance(n, maxSeen); set({ last: { ch: n, p: ctx.topIndex } }); } }, 400);
    }, { rootMargin: "0px 0px -30% 0px" });
    view.querySelectorAll(".prose [data-i]").forEach((el) => ctx.observer.observe(el));
    if (target > 1) requestAnimationFrame(() => $(`.prose [data-i="${target}"]`)?.scrollIntoView({ block: "start" }));
    else window.scrollTo(0, 0);
  }
  advance(n, 0);

  if ($("#rd-prev")) $("#rd-prev").onclick = () => openSheet(`<h2 id="sheet-title">Previously</h2><p>${esc(wiki.chapters[prev.n].summary)}</p>`);
  $("#rd-cast").onclick = () => castSheet(n);
  $("#rd-aa").onclick = textSheet;
  $("#rd-focus").onclick = () => { set({ last: { ch: n, p: ctx.topIndex } }); location.hash = `#/read/${n}/focus`; };
  $("#rd-listen").onclick = () => {
    const st = A.status();
    if (st.ch === n && st.state !== "stopped") A.toggle(); else startListening(n, ctx.topIndex);
  };
  syncListenButton(A.status());
  if (A.status().ch === n) highlight(n, A.status().block);
}

/* Journal mode: the chapter is laid out in CSS columns, one column per journal page, and turned like pages. */
function setupPager(n, target) {
  const paper = $(".paper"), pv = $(".pgview"), sheet = $(".pgsheet");
  const prevCh = chapter(n - 1), nextCh = chapter(n + 1);
  const G = 48;
  let W = 0, k = 0, pages = 1, map = [], timer, probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;height:var(--lh);width:1px";
  paper.appendChild(probe);
  const pager = ctx.pager = { n };

  function measure() {
    sheet.style.transition = "none"; sheet.style.transform = "none";
    const x0 = sheet.getBoundingClientRect().left, step = W + G;
    map = []; let max = 0;
    sheet.querySelectorAll(".prose [data-i]").forEach((el) => {
      let rs = [];
      if (el.tagName === "P" || el.tagName === "H2") { const r = document.createRange(); r.selectNodeContents(el); rs = [...r.getClientRects()].filter((q) => q.width > 0); }
      if (!rs.length) rs = [el.getBoundingClientRect()];
      const s = Math.max(0, Math.floor((rs[0].left - x0 + 2) / step));
      const e = Math.max(s, Math.floor((rs[rs.length - 1].left - x0 + 2) / step));
      map[Number(el.dataset.i)] = { s, e }; max = Math.max(max, e);
    });
    pages = max + 1;
  }
  function layout(keep) {
    const here = keep === false ? target : ctx.topIndex;
    paper.style.removeProperty("--lh");
    const lh = Math.max(16, Math.round(probe.getBoundingClientRect().height));
    paper.style.setProperty("--lh", lh + "px");
    const top = pv.getBoundingClientRect().top + window.scrollY;
    const tabs = document.querySelector(".tabs")?.offsetHeight || 0;
    const pl = document.querySelector(".player"); const plh = pl && !pl.hidden ? pl.offsetHeight : 0;
    const foot = $(".pgfoot")?.offsetHeight || 44;
    const avail = innerHeight - top - tabs - plh - foot - 22;
    const rows = Math.max(6, Math.floor(avail / lh));
    pv.style.height = rows * lh + "px"; sheet.style.height = rows * lh + "px";
    W = pv.clientWidth - parseFloat(getComputedStyle(pv).paddingLeft);
    sheet.style.columnWidth = W + "px"; sheet.style.columnGap = G + "px";
    measure();
    const m = map[here]; show(m ? m.s : 0, true);
  }
  function show(p, instant) {
    k = Math.max(0, Math.min(pages - 1, p));
    sheet.style.transition = instant ? "none" : "";
    sheet.style.transform = `translateX(${-k * (W + G)}px)`;
    $("#pg-no").textContent = `${k + 1} / ${pages}`;
    $("#pg-prev").disabled = $("#pz-l").disabled = k === 0 && !prevCh;
    $("#pg-next").textContent = k === pages - 1 && nextCh ? "Next chapter ›" : "›";
    $("#pg-next").disabled = $("#pz-r").disabled = k === pages - 1 && !nextCh;
    const vis = []; map.forEach((m, i) => { if (m && m.s <= k && m.e >= k) vis.push(i); });
    if (vis.length) {
      ctx.topIndex = vis[0];
      clearTimeout(timer);
      timer = setTimeout(() => { if (ctx.pager !== pager) return; advance(n, vis[vis.length - 1]); set({ last: { ch: n, p: ctx.topIndex } }); }, 350);
    }
  }
  function turn(d) {
    if (d < 0 && k === 0) { if (prevCh) location.hash = `#/read/${prevCh.n}`; return; }
    if (d > 0 && k === pages - 1) { if (nextCh) location.hash = `#/read/${nextCh.n}`; return; }
    pv.classList.remove("flip-f", "flip-b"); void pv.offsetWidth; pv.classList.add(d > 0 ? "flip-f" : "flip-b");
    show(k + d);
  }
  pager.turn = turn; pager.layout = () => layout(true);
  pager.showPara = (i) => { const m = map[i]; if (m && !(m.s <= k && m.e >= k)) show(m.s); };
  $("#pg-prev").onclick = $("#pz-l").onclick = () => turn(-1);
  $("#pg-next").onclick = $("#pz-r").onclick = () => turn(1);
  let sx = 0, sy = 0;
  pv.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  pv.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
  }, { passive: true });
  layout(false);
  document.fonts?.ready.then(() => { if (ctx.pager === pager) layout(true); });
}
addEventListener("keydown", (e) => {
  if (!ctx.pager || e.target.closest?.("input, textarea, select") || !sheet.hidden) return;
  if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); ctx.pager.turn(1); }
  else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); ctx.pager.turn(-1); }
});
let _rl; addEventListener("resize", () => { clearTimeout(_rl); _rl = setTimeout(() => ctx.pager?.layout(), 150); });
new MutationObserver(() => {
  clearTimeout(_rl);
  _rl = setTimeout(() => {
    if (!ctx.readerCh) return;
    const j = !!get().journal;
    if (j !== !!ctx.pager) readerView(ctx.readerCh, ctx.topIndex); else ctx.pager?.layout();
  }, 120);
}).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "data-journal", "data-size", "data-font", "data-theme"] });

function castSheet(n) {
  const list = entriesInChapter(n), groups = {};
  list.forEach((e) => (groups[e.type] ||= []).push(e));
  openSheet(`<h2 id="sheet-title">In this chapter</h2>
    <p class="small muted">Everything below is something you’ve already met.</p>
    ${Object.keys(TYPES).filter((t) => groups[t]).map((t) => `<div class="type-tag" style="margin-top:1rem">${TYPES[t]}</div>
      <ul class="cast">${groups[t].map((e) => `<li><button data-entry="${e.id}"><span class="t">${esc(e.name)}</span></button></li>`).join("")}</ul>`).join("")}`);
}

function textSheet() {
  const s = get();
  openSheet(`<h2 id="sheet-title">Text</h2>
    <div class="field"><label for="q-size">Size</label><input id="q-size" type="range" min="0.9" max="1.7" step="0.05" value="${s.size}"></div>
    <div class="field"><label>Theme</label><div class="seg">${["lamplight", "parchment", "night"].map((t) => `<button class="chip-btn" data-theme="${t}" aria-pressed="${s.theme === t}">${t}</button>`).join("")}</div></div>
    <div class="field"><label>Font</label><div class="seg">${["serif", "sans"].map((t) => `<button class="chip-btn" data-font="${t}" aria-pressed="${s.font === t}">${t}</button>`).join("")}</div></div>
    <div class="field"><label>Journal mode</label><div class="seg"><button class="chip-btn" id="q-journal" aria-pressed="${!!s.journal}">${s.journal ? "On" : "Off"}</button></div></div>
    <div class="field"><label>Underline names</label><div class="seg">${[["all", "every mention"], ["first", "first only"], ["off", "off"]].map(([v, l]) => `<button class="chip-btn" data-terms="${v}" aria-pressed="${s.terms === v}">${l}</button>`).join("")}</div></div>`);
  $("#q-journal").onclick = () => { set({ journal: !get().journal }); store.applyAppearance(); textSheet(); };
  $("#q-size").oninput = (e) => { set({ size: Number(e.target.value) }); store.applyAppearance(); };
  sheetBody.querySelectorAll("[data-theme]").forEach((b) => b.onclick = () => { set({ theme: b.dataset.theme }); store.applyAppearance(); textSheet(); });
  sheetBody.querySelectorAll("[data-terms]").forEach((b) => b.onclick = () => {
    set({ terms: b.dataset.terms }); store.applyAppearance();
    if (ctx.readerCh) readerView(ctx.readerCh, ctx.topIndex);   // re-render so links appear/disappear immediately
    textSheet();
  });
  sheetBody.querySelectorAll("[data-font]").forEach((b) => b.onclick = () => { set({ font: b.dataset.font }); store.applyAppearance(); textSheet(); });
}

function wikiView(query = "", filter = "") {
  view.className = "wide";
  const all = wiki.entries, vis = all.filter(entryVisible);
  const q = query.trim().toLowerCase();
  const sortKey = (e) => e.name.replace(/^(The|King) /, "");
  const shown = vis.filter((e) => (!filter || e.type === filter) &&
    (!q || [e.name, ...e.aliases, ...visibleLayers(e).map((l) => l.text)].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const hidden = all.length - vis.length;
  view.innerHTML = `<h1>Wiki</h1>
    <input class="search" id="wk-q" type="search" placeholder="Search characters, places, terms…" value="${esc(query)}" aria-label="Search the wiki">
    <div class="filters" role="group" aria-label="Filter by type">
      <button class="chip-btn" data-f="" aria-pressed="${!filter}">All</button>
      ${Object.entries(TYPES).map(([k, v]) => `<button class="chip-btn" data-f="${k}" aria-pressed="${filter === k}">${v}</button>`).join("")}</div>
    <ul class="wiki-grid">${shown.map((e) => `<li><a href="#/wiki/${e.id}"><div class="type-tag">${TYPES[e.type]}</div><div class="t">${esc(e.name)}</div></a></li>`).join("")}</ul>
    ${shown.length ? "" : `<p class="muted">Nothing found yet.</p>`}
    ${get().shield && hidden ? `<div class="notice">${hidden} more ${hidden === 1 ? "entry is" : "entries are"} hidden by the spoiler shield and will appear as you read.</div>` : ""}`;
  const input = $("#wk-q");
  input.oninput = () => { const pos = input.selectionStart; wikiView(input.value, filter); const n = $("#wk-q"); n.focus(); n.setSelectionRange(pos, pos); };
  view.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => wikiView(input.value, b.dataset.f));
}

function entryView(id) {
  view.className = "";
  const e = wiki.byId.get(id);
  if (!e || !entryVisible(e)) {
    view.innerHTML = `<p><a href="#/wiki">← Wiki</a></p><div class="notice">This entry unlocks as you read further. Keep going!</div>`; return;
  }
  const layers = visibleLayers(e), rel = (e.see || []).map((s) => wiki.byId.get(s)).filter((x) => x && entryVisible(x));
  const locked = e.layers.length - layers.length;
  view.innerHTML = `<p><a href="#/wiki">← Wiki</a></p>
  <article class="entry"><div class="type-tag">${TYPES[e.type]}</div><h1>${esc(e.name)}</h1>
  ${e.pron ? `<div class="pron">${esc(e.pron)} ${(A.ttsSupported || book.audio?.names?.[e.id]) ? `<button class="chip-btn" data-say="${e.id}" aria-label="Hear how to say ${esc(e.name)}">▶ Hear</button>` : ""}</div>` : ""}
  ${layers.map((l, i) => `<div class="layer ${i === layers.length - 1 ? "new" : ""}"><span class="from">From chapter ${l.ch}</span>${esc(l.text)}</div>`).join("")}
  ${e.learn ? `<p class="small"><a href="${e.learn}" target="_blank" rel="noopener noreferrer">Real-world background (Wikipedia) ↗</a></p>` : ""}
  ${get().shield && locked ? `<div class="notice">More about this will be revealed as you keep reading.</div>` : ""}
  ${rel.length ? `<h3>Related</h3><div class="related">${rel.map((r) => `<a class="chip-btn" href="#/wiki/${r.id}">${esc(r.name)}</a>`).join("")}</div>` : ""}</article>`;
}

function timelineView() {
  view.className = "";
  const vis = wiki.timeline.filter(timelineVisible), hidden = wiki.timeline.length - vis.length;
  view.innerHTML = `<h1>Timeline</h1>
  <ol class="tl">${vis.map((t) => `<li><div class="when">${esc(t.when)}</div><div class="what">${esc(t.text)}</div></li>`).join("")}</ol>
  ${vis.length ? "" : `<p class="muted">Start reading and events will appear here.</p>`}
  ${get().shield && hidden ? `<div class="notice">${hidden} later ${hidden === 1 ? "event is" : "events are"} hidden by the spoiler shield.</div>` : ""}`;
}

function settingsView() {
  const s = get(), f = s.frontier, vs = A.voices();
  view.className = "";
  const seg = (key, opts) => `<div class="seg">${opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<button class="chip-btn" data-set="${key}" data-val="${v}" aria-pressed="${s[key] === v}">${l}</button>`; }).join("")}</div>`;
  const toggle = (key, label, hint) => `<div class="field"><label for="t-${key}">${label}<small>${hint}</small></label><input id="t-${key}" type="checkbox" data-toggle="${key}" ${s[key] ? "checked" : ""}></div>`;
  view.innerHTML = `<h1>Settings</h1>
  <h2>Spoilers</h2>
  ${toggle("shield", "Spoiler shield", "The wiki and timeline only reveal what you’ve read. Turn off if you’ve finished.")}
  <div class="field"><label for="prog">My progress<small>Furthest point reached: ${f.ch ? `Chapter ${f.ch}` : "not started"}</small></label>
    <select id="prog"><option value="0">Not started</option>${book.chapters.map((c) => `<option value="${c.n}" ${f.ch === c.n && f.p >= c.blocks.length - 1 ? "selected" : ""}>Finished chapter ${c.n}</option>`).join("")}</select></div>
  <div class="field"><label>Reset progress<small>Forget where you are and hide everything again.</small></label><button class="chip-btn" id="reset">Reset</button></div>
  <h2>Reading</h2>
  <div class="field"><label for="size">Text size</label><input id="size" type="range" min="0.9" max="1.7" step="0.05" value="${s.size}"></div>
  <div class="field"><label>Theme</label>${seg("theme", ["lamplight", "parchment", "night"])}</div>
  <div class="field"><label>Font</label>${seg("font", ["serif", "sans"])}</div>
  ${toggle("journal", "Journal mode", "Shows the story on handwritten, lined journal paper.")}
  <div class="field"><label>Underline names<small>Off turns names into plain text. “In this chapter” still lists everyone.</small></label>${seg("terms", [["all", "every mention"], ["first", "first only"], ["off", "off"]])}</div>
  <h2>Narration</h2>
  ${toggle("recorded", "Use recorded narration", "Uses the narrator voice that comes with the book. Turn off to use your device’s own voice instead.")}
  ${toggle("autoadvance", "Continue to next chapter", "Keep narrating when a chapter ends.")}
  ${toggle("autoscroll", "Follow along", "Scroll the text to keep up with the narrator.")}
  ${A.ttsSupported ? `<details class="backup"><summary>Backup voice (your device)</summary>
    <p class="muted small">Only used for text that has no recording yet, such as a paragraph I just edited, or if you turn recorded narration off.</p>
    <div class="field"><label for="voice">Device voice</label>
      <select id="voice"><option value="">Default</option>${vs.map((v) => `<option value="${esc(v.name)}" ${s.voice === v.name ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></div>
    <div class="field"><label>Try it</label><button class="chip-btn" id="try">▶ Test voice</button></div>
    ${toggle("pron", "Use pronunciation guide", "Say names like Naslayil and Hudashahar the way the wiki spells them.")}
  </details>` : ""}
  <div class="field"><label>Printable PDF<small>Pick chapters, paper size, and a folded booklet or plain pages.</small></label><button class="chip-btn" id="pdf-open">Make PDF</button></div>
  <div class="field"><label>Walkthrough<small>A quick tour of the reader’s buttons.</small></label><button class="chip-btn" id="tour-again">Replay</button></div>
  <p class="muted small" style="margin-top:2rem">Progress and settings are saved only on this device.</p>`;
  view.querySelectorAll("[data-set]").forEach((b) => b.onclick = () => { set({ [b.dataset.set]: b.dataset.val }); store.applyAppearance(); settingsView(); });
  view.querySelectorAll("[data-toggle]").forEach((c) => c.onchange = () => { set({ [c.dataset.toggle]: c.checked }); store.applyAppearance(); if (c.dataset.toggle === "shield") settingsView(); });
  $("#size").oninput = (e) => { set({ size: Number(e.target.value) }); store.applyAppearance(); };
  $("#prog").onchange = (e) => {
    const n = Number(e.target.value);
    set({ frontier: n ? { ch: n, p: chapter(n).blocks.length - 1 } : { ch: 0, p: 0 }, last: { ch: Math.min(n + 1, book.chapters.length) || 1, p: 0 } });
    settingsView();
  };
  $("#reset").onclick = () => { if (confirm("Reset your reading progress on this device?")) { set({ frontier: { ch: 0, p: 0 }, last: { ch: 1, p: 0 } }); A.stop(); settingsView(); } };
  $("#voice")?.addEventListener("change", (e) => set({ voice: e.target.value }));
  $("#pdf-open").onclick = pdfSheet;
  $("#tour-again").onclick = () => { set({ tour: false }); const n = get().last.ch || 1; if (location.hash === `#/read/${n}`) route(); else location.hash = `#/read/${n}`; };
  $("#try")?.addEventListener("click", () => speakOnce("Neil Chapman drew Chione and stepped into the snow."));
}

function sayName(e) {
  const c = get().recorded && book.audio?.names?.[e.id];
  if (!c) return speakOnce(D.spokenForm(e), true);
  if (A.status().state === "playing") A.pause();
  speechSynthesis?.cancel();
  nameEl ||= new Audio(); nameEl.src = c.f; nameEl.play().catch(() => speakOnce(D.spokenForm(e), true));
}
let nameEl = null;

function speakOnce(text, isName = false) {
  if (!A.ttsSupported) return;
  if (A.status().state === "playing") A.pause();   // pause (not stop) so the listener can resume afterwards
  const u = new SpeechSynthesisUtterance(isName ? text : D.narrationText(text));
  const v = A.voices().find((v) => v.name === get().voice); if (v) u.voice = v;
  u.rate = isName ? Math.min(get().rate, 0.9) : get().rate; speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------------- player ---------------- */
F.init({ startListening });
const pl = { el: $("#player"), play: $("#pl-play"), title: $("#pl-title"), bar: $("#pl-bar i") };
function startListening(n, fromBlock = 0, s = 0) {
  if (!A.ttsSupported && !A.hasRecorded(n)) { alert("This browser has no built-in narration voice."); return; }
  A.load(n, fromBlock); A.play(s);
}
function syncListenButton(st) {
  const b = $("#rd-listen"); if (!b) return;
  const mine = st.ch === ctx.readerCh && st.state !== "stopped";
  b.textContent = mine && st.state === "playing" ? "⏸ Pause" : "▶ Listen"; b.setAttribute("aria-pressed", String(mine && st.state === "playing"));
}
function highlight(n, i) {
  view.querySelectorAll(".prose .speaking").forEach((el) => el.classList.remove("speaking"));
  if (n !== ctx.readerCh || i < 0) return;
  const el = $(`.prose [data-i="${i}"]`); if (!el) return;
  el.classList.add("speaking");
  if (get().autoscroll && A.status().state === "playing") { if (ctx.pager) ctx.pager.showPara(i); else el.scrollIntoView({ block: "center", behavior: "smooth" }); }
}
A.on("state", (st) => {
  const on = st.state !== "stopped";
  pl.el.hidden = !on;
  document.documentElement.style.setProperty("--player-h", on ? "3.1rem" : "0px");
  pl.play.textContent = st.state === "playing" ? "⏸" : "▶";
  pl.play.setAttribute("aria-label", st.state === "playing" ? "Pause" : "Play");
  if (on) { const c = chapter(st.ch); pl.title.textContent = `Ch. ${st.ch} · ${c.title}`; pl.title.href = `#/read/${st.ch}`; }
  pl.bar.style.width = st.count ? `${(st.pos / st.count) * 100}%` : "0";
  syncListenButton(st);
});
A.on("para", (n, i) => { highlight(n, i); if (i >= 0) { advance(n, i); set({ last: { ch: n, p: i } }); } });
A.on("chapterchange", (n) => { if (F.isOpen() && F.current() === n - 1) location.hash = `#/read/${n}/focus`; else if (ctx.readerCh === n - 1) location.hash = `#/read/${n}`; });
$("#pl-play").onclick = A.toggle; $("#pl-prev").onclick = () => A.seek(-1); $("#pl-next").onclick = () => A.seek(1);
$("#pl-close").onclick = () => { A.setSleep("0"); $("#pl-sleep").value = "0"; A.stop(); highlight(0, -1); };
$("#pl-rate").value = String(get().rate); $("#pl-rate").onchange = (e) => A.setRate(Number(e.target.value));
$("#pl-sleep").onchange = (e) => A.setSleep(e.target.value);

/* ---------------- router ---------------- */
function route() {
  closeSheet(); F.close();
  ctx.observer?.disconnect(); ctx.readerCh = 0; ctx.pager = null;
  const [root, arg, sub] = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  let tab = "home";
  if (!root) homeView();
  else if (root === "read") {
    tab = "read";
    const n = arg ? Number(arg) : (get().last.ch || 1);
    if (!guardJump(n)) { history.replaceState(null, "", "#/"); tab = "home"; homeView(); }
    else {
      readerView(n);
      if (sub === "focus") { ctx.observer?.disconnect(); ctx.pager = null; F.open(n); }  // don't let the text underneath unlock spoilers
      else Tour.maybeStart();
    }
  } else if (root === "wiki") { tab = "wiki"; arg ? entryView(arg) : wikiView(); }
  else if (root === "timeline") { tab = "timeline"; timelineView(); }
  else if (root === "settings") { tab = "settings"; settingsView(); }
  else homeView();
  document.querySelectorAll("#tabs a").forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  document.title = (tab === "home" ? "" : tab[0].toUpperCase() + tab.slice(1) + " · ") + "Wolfblades";
  if (tab !== "read") window.scrollTo(0, 0);
}

store.applyAppearance();
D.load().then(() => {
  addEventListener("hashchange", route);
  if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => { if (location.hash === "#/settings") settingsView(); };
  route();
}).catch((err) => { view.innerHTML = `<p>Couldn’t load the book data. ${esc(err.message)}</p>`; });

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

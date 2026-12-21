// Printable PDF: a title page and the chosen chapters, set in Times, either as plain pages or imposed
// as a folded booklet (two book pages per sheet, ordered so the sheets nest and fold into a book).
// Runs entirely in the browser with pdf-lib (js/vendor), loaded only when someone asks for a PDF.
import { chapter, book, splitSentences } from "./data.js";

const PAPER = { letter: [612, 792], a4: [595.28, 841.89] };

function loadLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "js/vendor/pdf-lib.min.js";
    s.onload = () => res(window.PDFLib);
    s.onerror = () => rej(new Error("Couldn’t load the PDF tool. Check your connection and try again."));
    document.head.appendChild(s);
  });
}

const EM_RX = /(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)/g;
/** "plain _italic_ plain" -> [{t, i}] */
function italicRuns(text) {
  const out = []; let last = 0, m; EM_RX.lastIndex = 0;
  while ((m = EM_RX.exec(text))) { if (m.index > last) out.push({ t: text.slice(last, m.index), i: false }); out.push({ t: m[1], i: true }); last = m.index + m[0].length; }
  if (last < text.length) out.push({ t: text.slice(last), i: false });
  return out;
}

/**
 * opts: { chapters:[n], paper:"letter"|"a4", layout:"pages"|"booklet", sides:"double"|"single" }
 * Resolves to { bytes, pages, sheets }.
 */
export async function buildPdf(opts) {
  const { PDFDocument, StandardFonts, rgb } = await loadLib();
  const booklet = opts.layout === "booklet";
  const double = booklet || opts.sides === "double";
  const [PW, PH] = PAPER[opts.paper] || PAPER.letter;

  // Geometry of one book page, in points
  const page = booklet
    ? { w: PH / 2, h: PW, top: 52, bottom: 56, inner: 52, outer: 40, size: 10.5, lead: 14.6 }
    : { w: PW, h: PH, top: 72, bottom: 76, inner: double ? 88 : 72, outer: double ? 62 : 72, size: 12, lead: 17 };
  const marginL = (n) => (double ? (n % 2 === 1 ? page.inner : page.outer) : page.inner);   // odd = right-hand page: gutter on its left
  const textW = page.w - page.inner - page.outer;

  const doc = await PDFDocument.create();
  doc.setTitle("Wolfblades"); doc.setCreator("Wolfblades"); doc.setAuthor("Jacob Leigh");
  const F = {
    r: await doc.embedFont(StandardFonts.TimesRoman), i: await doc.embedFont(StandardFonts.TimesRomanItalic),
    b: await doc.embedFont(StandardFonts.TimesRomanBold),
  };
  const okChars = new Set(F.r.getCharacterSet());
  const clean = (s) => [...s.replace(/⁠| /g, " ").replace(/[–]/g, "–").replace(/◆/g, "*")]
    .map((c) => (okChars.has(c.codePointAt(0)) ? c : "?")).join("");

  // ---- layout: build logical pages as lists of draw ops
  const pages = [];                     // each: { ops: [], num: number|null }
  let cur = null, y = 0;
  const newPage = (numbered = true) => { cur = { ops: [], numbered }; pages.push(cur); y = page.h - page.top; return cur; };
  const pageNo = () => pages.length;     // 1-based number of the current page
  const text = (t, x, yy, font, size, extra = {}) => cur.ops.push({ t, x, y: yy, f: font, s: size, ...extra });
  const width = (t, font, size) => F[font].widthOfTextAtSize(t, size);

  // Title page
  newPage(false);
  const mid = page.w / 2;
  const centred = (t, font, size, yy) => text(t, mid - width(t, font, size) / 2, yy, font, size);
  centred("WOLFBLADES", "r", booklet ? 18 : 22, page.h * 0.62);
  const rule = page.h * 0.62 - (booklet ? 44 : 52);
  cur.ops.push({ line: true, x1: mid - 28, x2: mid + 28, y: rule });
  const sel = opts.chapters.slice().sort((a, b) => a - b);
  const span = sel.length === 1 ? `Chapter ${sel[0]}` : sel.every((n, k) => k === 0 || n === sel[k - 1] + 1) ? `Chapters ${sel[0]}–${sel[sel.length - 1]}` : `Chapters ${sel.join(", ")}`;
  centred("by Jacob Leigh", "i", booklet ? 11 : 13, rule - (booklet ? 24 : 28));
  centred(span, "i", booklet ? 9.5 : 11, rule - (booklet ? 46 : 54));
  centred("A work in progress", "i", booklet ? 9.5 : 11, 64);

  // A "word" is one or more styled parts that must stay together (e.g. an italic name plus its comma).
  const mkWord = (parts) => ({ parts, w: parts.reduce((t, p) => t + width(p.t, p.f, p.s) + (p.pad || 0), 0) });

  const wrap = (words, maxW, indent) => {
    const lines = []; let line = [], w = 0, avail = maxW - indent;
    const space = width(" ", "r", page.size);
    const flush = (last) => { lines.push({ words: line, last, indent: lines.length === 0 ? indent : 0, w }); line = []; w = 0; avail = maxW; };
    for (const wd of words) {
      const need = (line.length ? space : 0) + wd.w;
      if (w + need > avail && line.length) flush(false);
      w += (line.length ? space : 0) + wd.w; line.push(wd);
    }
    if (line.length) flush(true);
    return lines;
  };

  // Turn one paragraph (with _italics_) into words
  const wordsFor = (b) => {
    const words = [];
    [b.x].forEach((sent) => {
      let glueNext = false, prevTrail = true;
      for (const run of italicRuns(sent)) {
        const f = run.i ? "i" : "r", lead = /^\s/.test(run.t), trail = /\s$/.test(run.t);
        run.t.split(/\s+/).filter(Boolean).forEach((wd, j) => {
          const part = { t: clean(wd), f, s: page.size };
          if (glueNext || (j === 0 && !lead && !prevTrail)) { const last = words[words.length - 1]; last.parts.push(part); words[words.length - 1] = mkWord(last.parts); }
          else words.push(mkWord([part]));
          glueNext = false;
        });
        prevTrail = trail;
      }
    });
    return words;
  };

  const place = (lines) => {
    let k = 0;
    while (k < lines.length) {
      const room = Math.floor((y - page.bottom) / page.lead);
      let fit = Math.min(room, lines.length - k);
      const left = lines.length - k;
      if (fit < left) {                       // paragraph will split: avoid orphans and widows
        if (left >= 4 && fit === 1) fit = 0;
        else if (left - fit === 1 && fit > 2) fit -= 1;
      }
      if (fit <= 0) { newPage(); continue; }
      for (let j = 0; j < fit; j++, k++) drawLine(lines[k]);
      if (k < lines.length) newPage();
    }
  };
  const drawLine = (ln) => {
    y -= page.lead;
    const space = width(" ", "r", page.size);
    const gaps = ln.words.length - 1, slack = textW - ln.indent - ln.w;
    // justify unless it's the paragraph's last line or the gaps would stretch too far
    const stretch = !ln.last && gaps > 0 && slack / gaps < space * 1.1 ? slack / gaps : 0;
    let x = marginL(pageNo()) + ln.indent;
    ln.words.forEach((wd, idx) => {
      if (idx > 0) x += space + stretch;
      for (const pt of wd.parts) { text(pt.t, x, y + (pt.raise || 0), pt.f, pt.s); x += width(pt.t, pt.f, pt.s) + (pt.pad || 0); }
    });
  };

  // ---- chapters
  for (const n of sel) {
    const c = chapter(n); if (!c) continue;
    if (double && !booklet && pages.length % 2 === 1) newPage(false);        // start on a right-hand page (blank verso)
    newPage();
    const heading = c.blocks[0]?.t === "h" ? c.blocks[0].x : `Chapter ${n}`;
    y -= page.size * 3;
    const label = `CHAPTER ${n}`;
    const track = 3, lw = [...label].reduce((s, ch) => s + width(ch, "r", 9) + track, -track);
    let lx = marginL(pageNo()) + (textW - lw) / 2;
    for (const ch of label) { text(ch, lx, y, "r", 9); lx += width(ch, "r", 9) + track; }
    y -= page.lead * 1.6;
    // title, wrapped and centred
    const tsize = booklet ? 17 : 21;
    const tl = wrap(clean(heading).split(/\s+/).map((t) => mkWord([{ t, f: "b", s: tsize }])), textW, 0);
    for (const ln of tl) { y -= tsize * 1.25; const lw2 = ln.words.reduce((t, w2) => t + w2.w, 0) + width(" ", "r", page.size) * (ln.words.length - 1); text(ln.words.map((w2) => w2.parts[0].t).join(" "), marginL(pageNo()) + (textW - lw2) / 2, y, "b", tsize); }
    y -= page.lead * 1.2;
    cur.ops.push({ line: true, x1: marginL(pageNo()) + textW / 2 - 18, x2: marginL(pageNo()) + textW / 2 + 18, y });
    y -= page.lead * 1.6;

    let firstInSection = true;
    c.blocks.forEach((b, i) => {
      if (i === 0 && b.t === "h") return;
      if (b.t === "br") {
        if (y - page.lead * 3 < page.bottom) newPage();
        y -= page.lead * 1.1;
        const t = "*      *      *"; text(t, marginL(pageNo()) + (textW - width(t, "r", page.size)) / 2, y, "r", page.size);
        y -= page.lead * 0.5; firstInSection = true; return;
      }
      if (b.t === "h") {
        if (y - page.lead * 4 < page.bottom) newPage();
        y -= page.lead * 0.8; const t = clean(b.x);
        text(t, marginL(pageNo()) + (textW - width(t, "b", page.size)) / 2, y - page.lead, "b", page.size); y -= page.lead * 1.8; firstInSection = true; return;
      }
      const lines = wrap(wordsFor(b), textW, firstInSection ? 0 : page.size * 1.5);
      firstInSection = false;
      place(lines);
    });
  }

  // ---- number pages, then write them out (plain, or imposed for folding)
  const total = pages.length;
  const paint = (pdfPage, p, idx, ox) => {
    const sheetY = 0;
    for (const op of p.ops) {
      if (op.line) { pdfPage.drawLine({ start: { x: ox + op.x1, y: sheetY + op.y }, end: { x: ox + op.x2, y: sheetY + op.y }, thickness: 0.6, color: rgb(0.3, 0.3, 0.3) }); continue; }
      if (op.t) pdfPage.drawText(op.t, { x: ox + op.x, y: sheetY + op.y, font: F[op.f], size: op.s, color: rgb(0, 0, 0) });
    }
    if (p.numbered && p.ops.length) {
      const n = String(idx + 1), x = marginL(idx + 1) + (textW - width(n, "r", 9)) / 2;
      pdfPage.drawText(n, { x: ox + x, y: 34, font: F.r, size: 9, color: rgb(0.25, 0.25, 0.25) });
    }
  };

  let sheets = total;
  if (!booklet) {
    pages.forEach((p, idx) => { const pg = doc.addPage([page.w, page.h]); paint(pg, p, idx, 0); });
  } else {
    while (pages.length % 4) pages.push({ ops: [], numbered: false });   // pad to whole sheets
    const N = pages.length; sheets = N / 4;
    const side = (l, r) => {
      const pg = doc.addPage([PH, PW]);                                  // landscape sheet
      paint(pg, pages[l], l, 0); paint(pg, pages[r], r, PH / 2);
      pg.drawLine({ start: { x: PH / 2, y: 0 }, end: { x: PH / 2, y: 5 }, thickness: 0.4, color: rgb(0.6, 0.6, 0.6) });   // fold tick
      pg.drawLine({ start: { x: PH / 2, y: PW }, end: { x: PH / 2, y: PW - 5 }, thickness: 0.4, color: rgb(0.6, 0.6, 0.6) });
    };
    for (let s = 0; s < sheets; s++) {
      side(N - 1 - 2 * s, 2 * s);          // front: last page | first page
      side(2 * s + 1, N - 2 - 2 * s);      // back
    }
  }
  return { bytes: await doc.save(), pages: total, sheets, paper: opts.paper };
}

export const paperGuess = () => (/^en-(US|CA)|^es-(US|MX)/i.test(navigator.language || "") ? "letter" : "a4");
export const chapterCount = () => book.chapters.length;

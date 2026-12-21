// Narration. Each paragraph is played from whichever source is available and up to date:
//   - a recorded clip from data/audio.json (made by tools/render_audio.py), if the clip was made from
//     the paragraph's current text; otherwise
//   - the browser's built-in text-to-speech.
// So editing a paragraph never leaves stale audio playing: that paragraph falls back to TTS until re-rendered.
import { get, set } from "./store.js";
import { chapter, book, narrationText, splitSentences } from "./data.js";

const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
export const ttsSupported = !!synth;

const listeners = { para: new Set(), sentence: new Set(), state: new Set(), chapterchange: new Set() };
export const on = (ev, f) => (listeners[ev].add(f), () => listeners[ev].delete(f));
const emit = (ev, ...a) => listeners[ev].forEach((f) => f(...a));

let ch = 0, items = [], pos = 0, sIdx = 0, state = "stopped", token = 0, sleepTimer = 0, sleepEnd = false, wake = null;
let el = null, spare = null, clipPos = -1;   // two shared <audio> elements (playing / preloading the next clip), and which item `el` holds

const clipFor = (n, key, th) => {
  if (!get().recorded) return null;
  const c = book.audio?.clips?.[String(n)]?.[key];
  return c && c.th === th ? c : null;      // only trust a clip made from the current text
};
/** True if any paragraph of chapter n has an up-to-date recording. */
export const hasRecorded = (n) => !!chapter(n)?.blocks.some((b, i) => b.t === "p" && clipFor(n, String(i), b.h));

export const status = () => ({ ch, pos, s: sIdx, count: items.length, state, mode: items[pos]?.clip ? "clip" : "tts", block: items[pos]?.i ?? -1 });

function setState(s) {
  state = s; emit("state", status()); updateWake();
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = s === "playing" ? "playing" : s === "paused" ? "paused" : "none";
}
async function updateWake() {
  try {
    if (state === "playing" && "wakeLock" in navigator && !wake) {
      wake = await navigator.wakeLock.request("screen");
      wake.addEventListener("release", () => { wake = null; });   // the browser drops it whenever the page is hidden
    } else if (state !== "playing" && wake) { await wake.release(); wake = null; }
  } catch { wake = null; }
}
// Coming back to the app: take the screen lock again, and if the browser paused the clip behind our back, carry on.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || state !== "playing") return;
  updateWake();
  if (el && clipPos === pos && el.paused && !el.ended) el.play().catch(() => {});
});

export function voices() {
  return synth ? synth.getVoices().filter((v) => /^en/i.test(v.lang)).sort((a, b) => a.name.localeCompare(b.name)) : [];
}

function chunkify(text) {
  const sentences = text.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) || [text];
  const out = [];
  for (const s of sentences) {
    if (s.length <= 220) { out.push(s.trim()); continue; }
    let cur = "";
    for (const part of s.split(/(?<=[,;:—])\s+/)) {
      if ((cur + " " + part).length > 220 && cur) { out.push(cur.trim()); cur = part; } else cur += " " + part;
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out.filter(Boolean);
}

/** Prepare a chapter for narration (doesn't start playing). */
export function load(n, startBlock = 0) {
  stopEngines();
  const c = chapter(n); if (!c) return false;
  ch = n;
  const head = c.blocks[0]?.t === "h" ? c.blocks[0] : null;
  items = [{ i: -1, sents: [`Chapter ${n}. ${c.title}.`], clip: head ? clipFor(n, "0", head.h) : null }];
  c.blocks.forEach((b, i) => {
    if (b.t === "p") items.push({ i, sents: splitSentences(b.x).map(narrationText), clip: clipFor(n, String(i), b.h) });
  });
  pos = Math.max(0, items.findIndex((it) => it.i >= startBlock)); sIdx = 0; clipPos = -1;
  setState("paused");
  emit("para", ch, items[pos]?.i ?? -1);
  return true;
}

function getEl() {
  // One shared element, created during the user's first tap: mobile browsers only allow
  // back-to-back playback if the same element that was unlocked by a gesture keeps being reused.
  if (!el) {
    // Two elements, both created in the user's tap: while one plays, the other has already loaded the next clip, so the
    // hand-over is instant. That matters with the screen off, where a gap (or a fresh load) lets the phone suspend the audio.
    const make = () => {
      const a = new Audio(); a.preload = "auto"; a._for = -1;
      a.addEventListener("timeupdate", () => { if (a === el) onTime(); });
      a.addEventListener("ended", () => { if (a === el && state === "playing") itemDone(); });
      a.addEventListener("error", () => {      // missing/blocked clip: fall back to the built-in voice for this paragraph
        if (a !== el) { a._for = -1; return; }
        const it = items[pos]; if (!it?.clip || state !== "playing") return;
        it.clip = null; clipPos = -1; startItem(sIdx);
      });
      return a;
    };
    el = make(); spare = make();
  }
  return el;
}

function onTime() {
  const it = items[pos]; if (!it?.clip || !el) return;
  const starts = it.clip.s; let k = 0;
  while (k + 1 < starts.length && el.currentTime >= starts[k + 1]) k++;
  if (k !== sIdx) { sIdx = k; emit("sentence", ch, it.i, k); }
  emit("state", status());
}

function stopEngines() {
  token++;
  synth?.cancel();
  for (const a of [el, spare]) if (a) { a.pause(); a.removeAttribute("src"); a.load(); a._for = -1; }
  clipPos = -1;
}

function startItem(startS = 0) {
  const it = items[pos]; if (!it) return;
  sIdx = startS;
  emit("para", ch, it.i);
  if (it.clip) playClip(it, startS); else speakTTS(it, startS);
}

function playClip(it, startS) {
  token++; synth?.cancel();
  getEl();
  const offset = it.clip.s[startS] || 0;
  if (spare._for === pos && offset === 0 && spare.src) {      // the next clip is already loaded in the spare element: swap and go
    const old = el; el = spare; spare = old; old.pause();
  }
  const e = el;
  if (e._for !== pos) { e.src = it.clip.f; e._for = pos; }
  clipPos = pos;
  e.defaultPlaybackRate = e.playbackRate = get().rate;
  if (offset > 0) e.addEventListener("loadedmetadata", () => { e.currentTime = offset; }, { once: true });
  else if (e.currentTime > 0.05) e.currentTime = 0;
  const go = () => e.play().catch(() => {
    // Backgrounded pages can refuse a play(); try once more shortly before giving up and showing "paused".
    setTimeout(() => { if (state === "playing" && e === el && e.paused) e.play().catch(() => setState("paused")); }, 400);
  });
  go();
  emit("sentence", ch, it.i, startS);
  preloadNext();
}

function preloadNext() {
  const nxt = items[pos + 1];
  if (!nxt?.clip || !spare) return;
  if (spare._for !== pos + 1) { spare.src = nxt.clip.f; spare._for = pos + 1; spare.load(); }
  spare.defaultPlaybackRate = spare.playbackRate = get().rate;
}

function speakTTS(it, startS) {
  if (!synth) return itemDone();
  if (el) el.pause();
  const my = ++token;
  synth.cancel();
  const chunks = [];
  it.sents.forEach((t, s) => { if (s >= startS) chunkify(t).forEach((c) => chunks.push({ t: c, s })); });
  let k = 0, lastS = -1;
  const v = voices().find((v) => v.name === get().voice);
  const next = () => {
    if (my !== token) return;
    if (k >= chunks.length) return itemDone();
    const c = chunks[k++];
    if (c.s !== lastS) { lastS = c.s; sIdx = c.s; emit("sentence", ch, it.i, c.s); }
    const u = new SpeechSynthesisUtterance(c.t);
    if (v) u.voice = v;
    u.lang = v?.lang || "en-US";
    u.rate = get().rate;
    u.onend = next;
    u.onerror = (e) => { if (my === token && e.error !== "interrupted" && e.error !== "canceled") next(); };
    synth.speak(u);
  };
  next();
}

function itemDone() {
  if (pos + 1 < items.length) { pos++; sIdx = 0; emit("state", status()); startItem(0); }
  else chapterEnded();
}

function chapterEnded() {
  const nextCh = chapter(ch + 1);
  if (sleepEnd) { sleepEnd = false; setSleep("0"); stop(); return; }
  if (get().autoadvance && nextCh) {
    const cur = ch;
    load(ch + 1, -1); emit("chapterchange", cur + 1);
    play();
  } else setState("paused");
}

export function play(startS) {
  if (!items.length) return;
  const it = items[pos];
  if (startS === undefined && it.clip && clipPos === pos && el?.src) el.play().catch(() => setState("paused"));   // resume mid-clip
  else startItem(startS ?? sIdx);
  setState("playing");
  if ("mediaSession" in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `Chapter ${ch}: ${chapter(ch).title}`, artist: "Jacob Leigh", album: "Wolfblades" });
  }
}
export function pause() {
  token++; synth?.cancel(); el?.pause();
  setState("paused");
}
export const toggle = () => (state === "playing" ? pause() : play());
export function seek(delta) {
  if (!items.length) return;
  pos = Math.min(items.length - 1, Math.max(0, pos + delta)); sIdx = 0; clipPos = -1;
  if (state === "playing") startItem(0); else emit("para", ch, items[pos].i);
  emit("state", status());
}
export function jumpToBlock(block, s = 0) {
  const k = items.findIndex((it) => it.i >= block);
  if (k < 0) return;
  pos = k; sIdx = s; clipPos = -1;
  if (state === "playing") startItem(s); else emit("para", ch, items[pos].i);
  emit("state", status());
}
export function stop() { stopEngines(); items = []; ch = 0; pos = 0; setState("stopped"); }
export function setRate(r) {
  set({ rate: r });
  for (const a of [el, spare]) if (a) a.defaultPlaybackRate = a.playbackRate = r;
  if (state === "playing" && !items[pos]?.clip) startItem(sIdx);
}
export function setSleep(v) {
  clearTimeout(sleepTimer); sleepEnd = v === "end";
  if (v && v !== "0" && v !== "end") sleepTimer = setTimeout(() => { pause(); }, Number(v) * 60000);
}

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler?.("play", () => play()); ms.setActionHandler?.("pause", pause);
  ms.setActionHandler?.("nexttrack", () => seek(1)); ms.setActionHandler?.("previoustrack", () => seek(-1));
}

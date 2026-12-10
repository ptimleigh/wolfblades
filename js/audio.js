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
let el = null, clipPos = -1;   // shared <audio> element, and which item it currently holds

const clipFor = (n, key, th) => {
  if (!get().recorded) return null;
  const c = book.audio?.clips?.[String(n)]?.[key];
  return c && c.th === th ? c : null;      // only trust a clip made from the current text
};
/** True if any paragraph of chapter n has an up-to-date recording. */
export const hasRecorded = (n) => !!chapter(n)?.blocks.some((b, i) => b.t === "p" && clipFor(n, String(i), b.h));

export const status = () => ({ ch, pos, s: sIdx, count: items.length, state, mode: items[pos]?.clip ? "clip" : "tts", block: items[pos]?.i ?? -1 });

function setState(s) { state = s; emit("state", status()); updateWake(); }
async function updateWake() {
  try {
    if (state === "playing" && "wakeLock" in navigator && !wake) wake = await navigator.wakeLock.request("screen");
    else if (state !== "playing" && wake) { await wake.release(); wake = null; }
  } catch { wake = null; }
}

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
    el = new Audio(); el.preload = "auto";
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("ended", () => { if (state === "playing") itemDone(); });
    el.addEventListener("error", () => {      // missing/blocked clip: fall back to the built-in voice for this paragraph
      const it = items[pos]; if (!it?.clip || state !== "playing") return;
      it.clip = null; clipPos = -1; startItem(sIdx);
    });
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
  if (el) { el.pause(); el.removeAttribute("src"); el.load(); }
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
  const e = getEl(), offset = it.clip.s[startS] || 0;
  e.src = it.clip.f; clipPos = pos;
  e.defaultPlaybackRate = e.playbackRate = get().rate;
  if (offset > 0) e.addEventListener("loadedmetadata", () => { e.currentTime = offset; }, { once: true });
  e.play().catch(() => setState("paused"));
  emit("sentence", ch, it.i, startS);
  const nxt = items[pos + 1]?.clip; if (nxt) fetch(nxt.f).catch(() => {});   // warm the cache so the next clip starts instantly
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
    navigator.mediaSession.metadata = new MediaMetadata({ title: `Chapter ${ch}: ${chapter(ch).title}`, artist: "Wolfblades" });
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
  if (el) el.defaultPlaybackRate = el.playbackRate = r;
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

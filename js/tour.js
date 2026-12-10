// First-time walkthrough: a spotlight on each control in turn, with a short explanation.
import { get, set } from "./store.js";

const STEPS = [
  { sel: "#rd-listen", top: true, title: "Listen", text: "Hear the chapter read aloud. The text is highlighted as it goes, and the screen can stay locked." },
  { sel: "#rd-focus", top: true, title: "Focus", text: "One sentence at a time. Tap or swipe to move on, or let the narrator carry you." },
  { sel: "#rd-cast", top: true, title: "In this chapter", text: "Everyone and everything you’ve met so far, in one list." },
  { sel: "#rd-aa", top: true, title: "Text settings", text: "Change the size, font and theme, or hide the underlines under names." },
  { sel: ".prose .term", title: "Underlined names", text: "Tap one for a quick note. It only tells you what you’ve already read, so there are no spoilers." },
  { sel: ".prose p:not(:first-child)", title: "Any paragraph", text: "Tap a paragraph to listen from there, bookmark it, or mark your place." },
  { sel: '#tabs [data-tab="wiki"]', bottom: true, title: "The wiki", text: "People, places and ideas, growing as you read. Timeline and Settings are next to it." },
];

let root, i, steps, onKey, onResize;

export function maybeStart() {
  if (get().tour || document.getElementById("tour")) return;
  setTimeout(() => { if (!document.getElementById("tour")) start(); }, 500);
}

export function start() {
  steps = STEPS.filter((s) => document.querySelector(s.sel));
  if (!steps.length) return;
  root = document.createElement("div");
  root.id = "tour";
  root.innerHTML = `<div class="tour-spot"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-t" tabindex="-1">
      <div class="tour-dots"></div><h3 id="tour-t"></h3><p></p>
      <div class="tour-btns"><button class="chip-btn" data-t="skip">Skip</button><span class="spacer"></span>
        <button class="chip-btn" data-t="back">Back</button><button class="btn small" data-t="next">Next</button></div></div>`;
  document.body.appendChild(root);
  root.addEventListener("click", (e) => {
    const t = e.target.closest("[data-t]")?.dataset.t;
    if (t === "next") go(i + 1); else if (t === "back") go(i - 1); else if (t === "skip") end();
  });
  onKey = (e) => { if (e.key === "Escape") end(); else if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1); };
  onResize = () => place();
  document.addEventListener("keydown", onKey); addEventListener("resize", onResize);
  go(0);
}

function end() {
  set({ tour: true });
  root?.remove(); root = null;
  document.removeEventListener("keydown", onKey); removeEventListener("resize", onResize);
  window.scrollTo(0, 0);
}

function go(n) {
  if (n < 0) return;
  if (n >= steps.length) return end();
  i = n;
  const s = steps[i], el = document.querySelector(s.sel);
  if (s.top) window.scrollTo(0, 0); else if (!s.bottom) el.scrollIntoView({ block: "center" });
  const card = root.querySelector(".tour-card");
  card.querySelector("h3").textContent = s.title;
  card.querySelector("p").textContent = s.text;
  card.querySelector(".tour-dots").innerHTML = steps.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("");
  card.querySelector('[data-t="back"]').hidden = i === 0;
  card.querySelector('[data-t="next"]').textContent = i === steps.length - 1 ? "Done" : "Next";
  card.querySelector('[data-t="skip"]').hidden = i === steps.length - 1;
  requestAnimationFrame(() => { place(); card.focus({ preventScroll: true }); });
}

function place() {
  if (!root) return;
  const el = document.querySelector(steps[i].sel); if (!el) return;
  const r = el.getBoundingClientRect(), pad = 6, spot = root.querySelector(".tour-spot"), card = root.querySelector(".tour-card");
  // Tall targets (a whole paragraph) are only outlined along their first lines
  const h = Math.min(r.height, 140);
  Object.assign(spot.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: h + pad * 2 + "px" });
  const ch = card.offsetHeight, below = r.top + h + pad + 12;
  const top = below + ch < innerHeight - 8 ? below : Math.max(8, r.top - pad - 12 - ch);
  card.style.top = top + "px";
}

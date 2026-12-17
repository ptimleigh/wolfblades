#!/usr/bin/env python3
"""Render narration clips (one mp3 per paragraph) with the free Kokoro voice model.

    python3 tools/render_audio.py --model PATH/kokoro-v1.0.onnx --voices PATH/voices-v1.0.bin [--chapters 1 2]

Setup (once):  python3 -m venv venv && venv/bin/pip install kokoro-onnx soundfile regex
               model files: https://github.com/thewh1teagle/kokoro-onnx/releases (model-files-v1.0)
               ffmpeg must be installed.
Run `python3 tools/build.py` first so data/book.json is current.

It only re-renders what changed: each clip remembers a hash of the exact text that was spoken
(plus voice and speed), so editing one paragraph, or fixing how a name is said, re-renders only
the paragraphs affected. Output: audio/chNN/pNNNN.mp3 and data/audio.json.

Each clip also records where every sentence starts, so Focus mode can follow the voice.
"""
import argparse, hashlib, io, json, pathlib, re, subprocess, sys
import numpy as np, regex, soundfile as sf

ROOT = pathlib.Path(__file__).resolve().parent.parent
VOICE, SPEED, NAME_SPEED, VERSION = "am_onyx", 0.95, 0.85, 1      # bump VERSION to force a full re-render

# Must match splitSentences() in js/data.js exactly (verified by tools/check_sentences.js).
SPLIT = regex.compile(r"(?<=[.!?…][\"”’')\]_]*)\s+(?=[\"“‘'(_]*[A-Z“])")
def sentences(text):
    return [x.strip() for x in SPLIT.split(text) if x.strip()]

EM = re.compile(r"(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)")
def sha(s): return hashlib.sha1(s.encode("utf-8")).hexdigest()[:12]
def norm(s): return s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')

# --- name respellings: same logic as spokenForm() in js/data.js
def spoken(e):
    join = lambda s: re.sub(r"(?<=\w)-(?=\w)", "", s)
    if e.get("say"): return join(e["say"])
    p = e.get("pron") or ""
    if p and not re.search(r"[\s,]", p):
        q = join(p.lower()); return q[0].upper() + q[1:]
    return e["aliases"][0]

def make_prep(wiki):
    rules = []
    for e in wiki["entries"]:
        sp = spoken(e); multi = bool(re.search(r"[\s,]", sp))
        target = e["aliases"][0] if multi else next((a for a in e["aliases"] if " " not in a), e["aliases"][0])
        if sp != target:
            rules.append((re.compile(r"(?<![\w'])" + re.escape(norm(target)) + r"(?!\w)"), sp))
    def prep(t):
        t = EM.sub(r"\1", norm(t))   # italics are for the page; the voice just reads the words
        t = re.sub(r"\*{2,}ing", "bleeping", t); t = re.sub(r"\*{2,}", "bleep", t)
        t = re.sub(r"[★☆]{2,}", lambda m: f"{m.group().count('★')} out of {len(m.group())} stars", t)   # danger ratings
        t = re.sub(r"\s*\n\s*", " ", t)
        for rx, sp in rules: t = rx.sub(sp, t)
        return t
    return prep

def encode_mp3(audio, sr):
    wav = io.BytesIO(); sf.write(wav, audio, sr, format="WAV", subtype="PCM_16")
    return subprocess.run(["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-ac", "1", "-b:a", "48k", "-f", "mp3", "pipe:1"],
                          input=wav.getvalue(), capture_output=True, check=True).stdout

def block_voices(c, rules):
    """content/voices.json: {"2": [{"cue": "text inside the first paragraph", "voice": "am_eric"}]}.
    From the cue's paragraph, that voice reads on until the next scene break (or the chapter's end)."""
    out, bl = {}, c["blocks"]
    for r in rules.get(str(c["n"]), []):
        start = next((i for i, b in enumerate(bl) if b["t"] == "p" and norm(r["cue"]) in norm(EM.sub(r"\1", b["x"]))), None)
        if start is None: sys.exit(f"voices.json: cue not found in chapter {c['n']}: {r['cue']!r}")
        for i in range(start, len(bl)):
            if bl[i]["t"] == "br": break
            out[i] = r["voice"]
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True); ap.add_argument("--voices", required=True)
    ap.add_argument("--chapters", nargs="*", type=int); ap.add_argument("--limit", type=int, help="render at most N clips (testing)")
    a = ap.parse_args()

    from kokoro_onnx import Kokoro
    book = json.loads((ROOT / "data/book.json").read_text(encoding="utf-8"))
    wiki = json.loads((ROOT / "data/wiki.json").read_text(encoding="utf-8"))
    prep = make_prep(wiki)
    vp = ROOT / "content/voices.json"; vrules = json.loads(vp.read_text(encoding="utf-8")) if vp.exists() else {}
    mpath = ROOT / "data/audio.json"
    man = json.loads(mpath.read_text()) if mpath.exists() and mpath.read_text().strip() not in ("", "{}") else {}
    if man.get("voice") != VOICE: man = {"voice": VOICE, "clips": {}, "names": {}}
    k = Kokoro(a.model, a.voices)
    done = 0

    # Name pronunciations for the wiki "Hear" button: audio/names/<id>.mp3 (always checked, cheap)
    names = man.setdefault("names", {}); (ROOT / "audio/names").mkdir(parents=True, exist_ok=True)
    for e in wiki["entries"]:
        if not e.get("pron"): continue
        text = spoken(e)
        rh = sha(f"{text}|{VOICE}|{NAME_SPEED}|{VERSION}")
        f = ROOT / "audio/names" / f"{e['id']}.mp3"
        if names.get(e["id"], {}).get("rh") == rh and f.exists(): continue
        audio, sr = k.create(text + ".", voice=VOICE, speed=NAME_SPEED, lang="en-us")
        f.write_bytes(encode_mp3(np.concatenate([audio, np.zeros(int(sr * 0.2), dtype=np.float32)]), sr))
        names[e["id"]] = {"f": str(f.relative_to(ROOT)), "rh": rh}; print("name", e["id"], text, flush=True)
    for gone in [i for i in names if i not in {e["id"] for e in wiki["entries"] if e.get("pron")}]:
        (ROOT / names[gone]["f"]).unlink(missing_ok=True); del names[gone]

    for c in book["chapters"]:
        if a.chapters and c["n"] not in a.chapters: continue
        n = str(c["n"])
        outdir = ROOT / "audio" / f"ch{c['n']:02d}"; outdir.mkdir(parents=True, exist_ok=True)
        # Clips are matched by content (render hash), not position, so inserting or deleting a paragraph
        # doesn't force everything after it to be re-rendered: old clips are pooled and re-filed.
        pool = {}
        for v in man["clips"].get(n, {}).values():
            f = ROOT / v["f"]
            if f.exists(): pool[v["rh"]] = (v, f.read_bytes())
        clips = man["clips"][n] = {}
        # key "0" = the spoken chapter announcement; other keys = paragraph block index
        jobs = [("0", f"Chapter {c['n']}. {c['blocks'][0]['x']}." if c["blocks"][0]["t"] == "h" else f"Chapter {c['n']}.", c["blocks"][0].get("h", ""))]
        jobs += [(str(i), b["x"], b["h"]) for i, b in enumerate(c["blocks"]) if b["t"] == "p"]

        bv = block_voices(c, vrules)
        for key, text, th in jobs:
            voice = bv.get(int(key), VOICE)
            sents = [prep(s) for s in sentences(text)]
            rh = sha("|".join(sents) + f"|{voice}|{SPEED}|{VERSION}")
            fpath = outdir / f"p{int(key):04d}.mp3"
            if rh in pool:
                old, data = pool[rh]
                fpath.write_bytes(data)
                clips[key] = {**old, "f": str(fpath.relative_to(ROOT)), "th": th}
                continue
            if a.limit is not None and done >= a.limit: break
            parts, starts, t = [], [], 0.0
            sr = 24000
            for s in sents:
                audio, sr = k.create(s, voice=voice, speed=SPEED, lang="en-us")
                starts.append(round(t, 2)); parts += [audio, np.zeros(int(sr * 0.12), dtype=np.float32)]
                t += len(audio) / sr + 0.12
            parts.append(np.zeros(int(sr * 0.35), dtype=np.float32)); t += 0.35   # breath between paragraphs
            fpath.write_bytes(encode_mp3(np.concatenate(parts), sr))
            clips[key] = {"f": str(fpath.relative_to(ROOT)), "th": th, "rh": rh, "d": round(t, 2), "s": starts}
            done += 1
            mpath.write_text(json.dumps(man, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")   # resumable
            print(f"ch{c['n']} block {key}: {t:.1f}s", flush=True)
        used = {ROOT / v["f"] for v in clips.values()}
        for f in outdir.glob("p*.mp3"):
            if f not in used: f.unlink()
    mpath.write_text(json.dumps(man, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("done; rendered", done, "clips")

if __name__ == "__main__":
    main()

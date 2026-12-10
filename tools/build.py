#!/usr/bin/env python3
"""Compile content/ into data/ for the web app and validate the wiki.

    python3 tools/build.py

Inputs : content/chapters/NN.md   (one file per chapter; "## " = heading, "* * *" = scene break)
         content/wiki.json        (entries, timeline, chapter summaries)
Outputs: data/book.json, data/wiki.json

Spoiler gating works by "cues": a layer/timeline item carries a short phrase from
the chapter text. At build time the cue is resolved to the paragraph that contains
it, so the reader only sees that fact once they've reached that paragraph.
"""
import hashlib, json, re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
CH_DIR = ROOT / "content" / "chapters"
OUT = ROOT / "data"

def norm(s):
    # Character-for-character so string indices line up with the original text.
    return (s.replace("’", "'").replace("‘", "'")
             .replace("“", '"').replace("”", '"').replace(" ", " "))

EM = re.compile(r"(?<!\w)_(?=\S)([^_\n]+?)(?<=\S)_(?!\w)")   # italics are written _like this_
def plain(x):
    return EM.sub(r"\1", x)

def alias_regex(aliases):
    parts = sorted({norm(a) for a in aliases}, key=len, reverse=True)
    return re.compile(r"(?<![\w'])(?:" + "|".join(re.escape(p) for p in parts) + r")(?!\w)")

def fingerprint(text):
    """Short hash of a block's text. Recorded audio stores the hash of the text it was made from,
    so the app can tell when a paragraph has been edited since it was recorded."""
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]

def parse_chapter(path):
    blocks = []
    for raw in re.split(r"\n\s*\n", path.read_text(encoding="utf-8").strip()):
        raw = raw.strip()
        if not raw:
            continue
        if raw.startswith("## "):
            blocks.append({"t": "h", "x": raw[3:].strip()})
        elif re.fullmatch(r"(\*\s*){3,}", raw):
            blocks.append({"t": "br"})
        else:
            blocks.append({"t": "p", "x": raw})
    return blocks

def main():
    errors, warnings = [], []
    chapters = []
    for f in sorted(CH_DIR.glob("*.md")):
        n = int(f.stem)
        blocks = parse_chapter(f)
        for b in blocks:
            if "x" in b:
                b["h"] = fingerprint(b["x"])
        title = next((b["x"] for b in blocks if b["t"] == "h"), f"Chapter {n}")
        words = sum(len(b["x"].split()) for b in blocks if b["t"] in ("p", "h"))
        chapters.append({"n": n, "title": title, "words": words, "blocks": blocks})
    by_n = {c["n"]: c for c in chapters}

    wiki = json.loads((ROOT / "content" / "wiki.json").read_text(encoding="utf-8"))

    def resolve(ch, cue, where):
        c = by_n.get(ch)
        if not c:
            errors.append(f"{where}: chapter {ch} does not exist")
            return 0
        cue_n = norm(cue)
        for i, b in enumerate(c["blocks"]):
            if b["t"] != "br" and cue_n in norm(plain(b["x"])):
                return i
        errors.append(f"{where}: cue not found in chapter {ch}: {cue!r}")
        return 0

    ids = set()
    for e in wiki["entries"]:
        if e["id"] in ids:
            errors.append(f"duplicate id {e['id']}")
        ids.add(e["id"])
        for L in e["layers"]:
            L["p"] = resolve(L["ch"], L["cue"], f"{e['id']}")
        e["layers"].sort(key=lambda L: (L["ch"], L["p"]))  # display in reading order
        for s in e.get("see", []):
            if s not in {x["id"] for x in wiki["entries"]}:
                errors.append(f"{e['id']}: 'see' refers to unknown id {s}")

        # First time any alias appears in running text must not precede the first reveal.
        rx = alias_regex(e["aliases"])
        first = None
        for c in chapters:
            for i, b in enumerate(c["blocks"]):
                if b["t"] == "p" and rx.search(norm(plain(b["x"]))):
                    first = (c["n"], i)
                    break
            if first:
                break
        start = (e["layers"][0]["ch"], e["layers"][0]["p"])
        if first is None:
            warnings.append(f"{e['id']}: no alias occurs in the text")
        elif first < start:
            warnings.append(f"{e['id']}: appears at ch{first[0]} p{first[1]} before its first layer (ch{start[0]} p{start[1]}); the link will start later")

    for t in wiki["timeline"]:
        t["p"] = resolve(t["ch"], t["cue"], "timeline")

    # Leak check: wiki text must not name an entry before the reader has met it.
    intro = {e["id"]: (e["layers"][0]["ch"], e["layers"][0]["p"]) for e in wiki["entries"]}
    rxs = {e["id"]: alias_regex(e["aliases"]) for e in wiki["entries"]}
    def leaks(text, pos, where, own=None):
        for oid, rx in rxs.items():
            if oid != own and rx.search(norm(text)) and intro[oid] > pos:
                warnings.append(f"LEAK {where}: mentions {oid!r} before it is introduced (ch{intro[oid][0]} p{intro[oid][1]})")
    for e in wiki["entries"]:
        for L in e["layers"]:
            leaks(L["text"], (L["ch"], L["p"]), f"{e['id']} ch{L['ch']} {L['cue'][:30]!r}", own=e["id"])
    for t in wiki["timeline"]:
        leaks(t["text"] + " " + t["when"], (t["ch"], t["p"]), f"timeline {t['cue'][:30]!r}")

    OUT.mkdir(exist_ok=True)
    book = {"title": "Wolfblades", "chapters": chapters}
    (OUT / "book.json").write_text(json.dumps(book, ensure_ascii=False, indent=1), encoding="utf-8")
    wiki.pop("_readme", None)
    (OUT / "wiki.json").write_text(json.dumps(wiki, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"{len(chapters)} chapters, {sum(c['words'] for c in chapters)} words, "
          f"{len(wiki['entries'])} wiki entries, {len(wiki['timeline'])} timeline items")
    for w in warnings: print("warning:", w)
    for e in errors: print("ERROR:", e)
    sys.exit(1 if errors else 0)

if __name__ == "__main__":
    main()

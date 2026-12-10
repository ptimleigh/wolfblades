# Wolfblades

A reader, audiobook and spoiler-safe wiki for the book *Wolfblades*. A static web app: no server needed.

- `content/chapters/NN.md` – chapter text (`## Title`, `* * *` scene breaks, `_italics_`)
- `content/wiki.json` – wiki entries, timeline and "Previously" summaries (each layer unlocks at a `cue` phrase)
- `python3 tools/build.py` – compiles `data/book.json` and `data/wiki.json` and checks for spoiler leaks
- `tools/render_audio.py` – renders narration clips with Kokoro (voice still to be chosen)
- `python3 tools/make_hero.py` – regenerates the home-screen artwork

Publish with GitHub Pages (Settings → Pages → deploy from `main`).

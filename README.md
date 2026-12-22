# Sol-id

*Get your samba timing solid.* A drum pattern training aid for Sol Samba.

Live site (once GitHub Pages is switched on): https://charlierobson.github.io/sol-id/

Original design notes: [design-notes.txt](design-notes.txt).

Drum pattern training aid. Static web app (PWA) - no build step.

Run locally:

    python3 -m http.server 8000     # then open http://localhost:8000

(Opening index.html straight from disk will not work: samples/patterns are fetched, and the service worker needs http.)

Install on phone/tablet: host the folder over HTTPS, open it, then "Add to Home Screen".
Bump `VERSION` in `sw.js` whenever you change app files so installed copies refresh.

Patterns can be created and edited in the app (Edit / New pattern) and kept under My patterns, or downloaded as files.
Pattern format: see the Help button in the app.
Samples: `samples/<id>/<ghost|normal|accent>_<n>.wav`, listed in `samples/index.json`.
The shipped wavs are synthesised placeholders (`python3 tools/make_assets.py`); drop in real recordings with the same names.

# MATIX — MAT112 Individual Self-Learning System

Local-first practice app for MAT112 Business Mathematics (UiTM). Decisions: Batch 17A2 Decision Register.

- `app/` — static site (vanilla JS, KaTeX vendored, offline service worker). Netlify publishes this folder.
- `app/data/` — compiled question bundle (generated; do not edit by hand).
- `tools/compile_bank.py` — compiles the frozen Batch 16D bank + 17A policy register into `app/data/`, applying 17A2 decisions and re-verifying every key.
- `tests/` — `npm test` (Node 20+): checker, LFS, parent-model and full-bundle fixtures.
- `reports/compile_report.json` — counts and key verification from the last compile.

Branches: `dev` = work in progress (Netlify branch deploy, no credits). `main` = released version (production deploy).
The private 16D academic archive (source PDFs, schemes) is NOT stored in this repository.

# Math 1 Question Bank

Mathematics (I) study site: all 344 questions from the SIM_2026 course
notes (Chapter 3 Geometry excluded), organized lesson by lesson, with a
smart board for handwritten steps (zoom/pan, lock zoom, per-question
handwriting saved on the visitor's device), solution steps, last-step
multiple choices, and progress that resumes where each visitor left off.

Developed by Omar Wael Omar.

## Tech

- React 19 + TypeScript, built with Vite
- Tailwind CSS 4
- KaTeX for math rendering, lucide-react for icons
- Inter (variable) via `@fontsource-variable/inter`
- No backend, no database, no AI, no environment variables — the question
  bank is embedded in the bundle, and each visitor's progress and
  handwriting are saved in their own browser (localStorage / IndexedDB).

## Run locally

```bash
npm install
npm run dev
```

## Deploy on Vercel

1. Push this repository to GitHub.
2. In Vercel, choose **Add New → Project** and import the repository.
3. Framework preset: **Vite** (Vercel detects it automatically).
4. Build command: `npm run build` — Output directory: `dist`.
5. No environment variables are needed. Click **Deploy**.

Every later push to the main branch redeploys automatically.

## Missed Questions + Common Mistakes counters

- **Missed Questions** is local only: ids of questions a visitor got
  wrong (wrong choice, "I made a mistake", or a Final Boss wrong
  answer) live in localStorage under `math1-question-bank:missed:v1`.
  Progress/handwriting keys are untouched; getting one right removes it.
- **Common Mistakes (غلطات الناس)** counts wrong answers across
  visitors with the [Abacus](https://abacus.jasoncameron.dev) API:
  namespace **`omar-math1-wrong-x7k2p9q4`**, one counter per question
  id (`GET /hit/<namespace>/<question-id>`), incremented at most once
  per device per question ever (localStorage
  `math1-question-bank:wrong-counted:v1` dedupes). Only the question
  id is sent. The section shows only questions with count >= 2,
  sorted by count. Abacus has no namespace-list endpoint, so counts
  are read per question with bounded concurrency, progressive
  rendering, 429 backoff, and a localStorage cache
  (`math1-question-bank:common-cache:v1`) shown instantly on reopen
  while a fresh scan runs.
- **Divergence:** all Abacus fetches (these wrong-counters and the
  tutorial click counters, namespace `omar-math1-od6kksn1zj`) live
  ONLY in this Vercel export's `src/App.tsx`. The Muse Space copy
  must keep zero external requests so sharing stays unblocked — there,
  Missed Questions works fully and Common Mistakes points to the live
  site instead of fetching. Never copy the counter helpers into the
  Space.

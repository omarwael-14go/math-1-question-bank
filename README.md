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
  visitors in a packed blob on
  [keyvalue.immanuel.co](https://keyvalue.immanuel.co) (anonymous
  app key **`ct7r64l6`**, no account): one character per question —
  its index in `A–Z a–z 0–9 - _` is how many devices got it wrong
  (capped at 63) — in fixed question order (LESSONS order; append
  new questions at the end, never reorder, or counts shift). The
  value travels in the URL path (~220-char ceiling), so the blob is
  split into shards of 178 questions (`c0`, `c1`, …) read in
  parallel — 2 requests total. (The previous design scanned one
  Abacus counter per question and tripped its 30-req/10s rate
  limit, checking only ~90/355 questions per open.) A wrong answer
  read-modify-writes its shard, at most once per device per
  question ever (localStorage `math1-question-bank:wrong-counted:v1`
  dedupes; the device is marked counted only after the write
  lands). Reads/writes retry on the service's occasional 503s, and
  a failed read never overwrites the blob. The section shows only
  questions with count >= 2, sorted by count, with a localStorage
  cache (`math1-question-bank:common-cache:v1`) shown instantly on
  reopen while a fresh fetch runs. No personal data is sent.
- **Divergence:** these blob fetches and the Abacus tutorial click
  counters (namespace `omar-math1-od6kksn1zj`) live ONLY in this
  Vercel export's `src/App.tsx`. The Muse Space copy must keep zero
  external requests so sharing stays unblocked — there, Missed
  Questions works fully and Common Mistakes points to the live site
  instead of fetching. Never copy the counter helpers into the
  Space.

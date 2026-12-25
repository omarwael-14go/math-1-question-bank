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

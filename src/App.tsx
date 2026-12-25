import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  Eye,
  Flag,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Menu,
  PenLine,
  SkipForward,
  Tablet,
} from "lucide-react";
import { BANK, LESSONS, TOTAL_QUESTIONS, type Lesson, type Question } from "./data/bank";
import { Tex } from "./components/Tex";
import { Board } from "./components/Board";
import {
  clearAllHandwriting,
  handwritingEpoch,
} from "./components/handwritingStorage";
// Omar's own logo (glasses OMAR mark), refreshed from his original
// "Omar Design" version to "Omar Software Eng." Self-hosted with a
// transparent background so it blends into the site palette.
import { omarLogo, omarLogoMarkWhite, omarLogoWhite } from "./assets/logos";
// White version for dark surfaces (sidebar, splash): white frame + text,
// pink M / blue R, transparent — sits directly on the dark background,
// no white chip behind it.


interface Progress {
  done: Record<string, boolean>;
  picked: Record<string, number>;
  lessonId: string;
  qIndexByLesson: Record<string, number>;
}

// Progress is saved in this browser (localStorage), so each visitor
// resumes exactly where they left off — same lesson, question, done
// marks, and picked choices. No accounts and nothing leaves the
// browser. If storage is unavailable, progress still works for the
// visit. (Older saved state may carry a `device` field from when
// there were device modes; it is ignored.)
const STORAGE_KEY = "math1-question-bank:progress:v1";

interface SavedState {
  progress: Progress;
  view: "home" | "question";
  tutorialSeen: boolean;
}

function freshProgress(): Progress {
  return {
    done: {},
    picked: {},
    lessonId: LESSONS[0]?.id ?? "",
    qIndexByLesson: {},
  };
}

function loadSaved(): SavedState {
  const fresh: SavedState = { progress: freshProgress(), view: "home", tutorialSeen: false };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const data = JSON.parse(raw) as Record<string, unknown>;

    const done: Record<string, boolean> = {};
    if (data.done && typeof data.done === "object") {
      for (const [id, v] of Object.entries(data.done as Record<string, unknown>)) {
        if (v === true) done[id] = true;
      }
    }

    const picked: Record<string, number> = {};
    if (data.picked && typeof data.picked === "object") {
      for (const [id, v] of Object.entries(data.picked as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 3) {
          picked[id] = v;
        }
      }
    }

    const lessonId =
      typeof data.lessonId === "string" && LESSONS.some((l) => l.id === data.lessonId)
        ? data.lessonId
        : (LESSONS[0]?.id ?? "");

    const qIndexByLesson: Record<string, number> = {};
    if (data.qIndexByLesson && typeof data.qIndexByLesson === "object") {
      const saved = data.qIndexByLesson as Record<string, unknown>;
      for (const lesson of LESSONS) {
        const v = saved[lesson.id];
        if (typeof v === "number" && Number.isFinite(v)) {
          qIndexByLesson[lesson.id] = Math.min(
            Math.max(0, Math.floor(v)),
            lesson.questions.length - 1,
          );
        }
      }
    }

    return {
      progress: { done, picked, lessonId, qIndexByLesson },
      view: data.view === "question" ? "question" : "home",
      // Saved state means this browser has opened the site before
      // (including progress saved before the tutorial existed), so the
      // first-visit tutorial must not interrupt returning visitors —
      // unless the saved flag is explicitly false, which only a full
      // "Reset progress" writes so the next reload starts over like a
      // brand-new visitor (splash, then tutorial).
      tutorialSeen: data.tutorialSeen === false ? false : true,
    };
  } catch {
    return fresh;
  }
}

const LETTERS = ["A", "B", "C", "D"];

export function App() {
  const [saved] = useState<SavedState>(loadSaved);
  const [progress, setProgress] = useState<Progress>(saved.progress);
  const [view, setView] = useState<"home" | "question">(saved.view);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // First visit only: no saved state in this browser yet. Skipping or
  // finishing marks it seen (saved with progress), and returning
  // visitors go straight to where they left off.
  const [tutorialSeen, setTutorialSeen] = useState(saved.tutorialSeen);
  // First visit only: a ~2s "Tablet recommended" splash (like the site
  // loading), then the tutorial. Returning visitors see neither, and
  // reopening "How to use" manually goes straight to the tutorial.
  const [splashOpen, setSplashOpen] = useState(!saved.tutorialSeen);
  // Bumped by a full reset (which deletes saved handwriting) so boards
  // mounted afterwards save under the new epoch.
  const [boardEpoch, setBoardEpoch] = useState(handwritingEpoch);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  useEffect(() => {
    if (!splashOpen) return;
    const timer = window.setTimeout(() => {
      setSplashOpen(false);
      setTutorialOpen(true);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [splashOpen]);

  const closeTutorial = useCallback(() => {
    setTutorialSeen(true);
    setTutorialOpen(false);
  }, []);

  // Save on every change so a reload or revisit resumes at the exact
  // last spot.
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...progress, view, tutorialSeen }),
      );
    } catch {
      // Storage unavailable (private mode etc.) — progress still
      // works for this visit.
    }
  }, [progress, view, tutorialSeen]);

  // Keep the page behind the splash/tutorial from scrolling.
  useEffect(() => {
    if (!tutorialOpen && !splashOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [tutorialOpen, splashOpen]);

  const lesson: Lesson =
    LESSONS.find((l) => l.id === progress.lessonId) ?? (LESSONS[0] as Lesson);
  const qIndex = Math.min(
    Math.max(0, progress.qIndexByLesson[lesson.id] ?? 0),
    lesson.questions.length - 1,
  );
  const question = lesson.questions[qIndex] as Question;

  const doneCount = useMemo(
    () => LESSONS.reduce((n, l) => n + l.questions.filter((q) => progress.done[q.id]).length, 0),
    [progress.done],
  );

  const openLesson = useCallback((lessonId: string, index?: number) => {
    setProgress((p) => ({
      ...p,
      lessonId,
      qIndexByLesson:
        index === undefined
          ? p.qIndexByLesson
          : { ...p.qIndexByLesson, [lessonId]: index },
    }));
    setView("question");
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const goToQuestion = useCallback(
    (index: number) => {
      const clamped = Math.min(Math.max(0, index), lesson.questions.length - 1);
      setProgress((p) => ({
        ...p,
        qIndexByLesson: { ...p.qIndexByLesson, [lesson.id]: clamped },
      }));
      window.scrollTo({ top: 0 });
    },
    [lesson],
  );

  // Full reset: clear all progress AND the first-visit seen flag, so
  // the next reload starts from the very beginning — "Tablet
  // recommended" splash, then the tutorial — exactly like a
  // brand-new visitor.
  const resetProgress = useCallback(() => {
    // Full reset also deletes every question's saved handwriting.
    setBoardEpoch(clearAllHandwriting());
    setProgress(freshProgress());
    setTutorialSeen(false);
    setView("home");
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const sidebar = (
    <Sidebar
      currentLessonId={lesson.id}
      done={progress.done}
      doneCount={doneCount}
      onOpenLesson={(id) => openLesson(id)}
      onHome={() => {
        setView("home");
        setDrawerOpen(false);
      }}
      onResetProgress={resetProgress}
      onHowToUse={() => {
        setDrawerOpen(false);
        setTutorialOpen(true);
      }}
    />
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Safe-area scrim: paints the notch/status-bar strip dark. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[env(safe-area-inset-top)] bg-[#131315]"
      />
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[300px] lg:block">{sidebar}</aside>
      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close lessons menu"
            className="absolute inset-0 bg-black/50"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 w-[300px] max-w-[86vw] shadow-2xl">
            {sidebar}
          </aside>
        </div>
      )}

      <div className="lg:pl-[300px]">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex items-center gap-3 bg-[#131315] px-4 pt-safe text-white lg:hidden">
          <button
            type="button"
            aria-label="Open lessons menu"
            onClick={() => setDrawerOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-white/10"
          >
            <Menu className="h-6 w-6" />
          </button>
          <div className="min-w-0 py-2">
            <p className="truncate text-sm font-semibold">
              {view === "question" ? lesson.title : "Mathematics (I)"}
            </p>
            <p className="text-xs text-white/60">
              {doneCount} of {TOTAL_QUESTIONS} done
            </p>
          </div>
          <span className="ml-auto rounded-xl bg-white/10 px-3 py-2 text-xs font-bold tabular-nums">
            {Math.round((doneCount / TOTAL_QUESTIONS) * 100)}%
          </span>
        </header>

        <main className="mx-auto w-full max-w-5xl px-4 py-6 pb-16 sm:px-6 lg:py-10">
          {view === "home" ? (
            <Home
              done={progress.done}
              doneCount={doneCount}
              lastLesson={lesson}
              lastIndex={qIndex}
              onOpenLesson={openLesson}
              onContinue={() => openLesson(lesson.id)}
            />
          ) : (
            <QuestionView
              key={question.id}
              lesson={lesson}
              question={question}
              index={qIndex}
              picked={progress.picked[question.id]}
              isDone={!!progress.done[question.id]}
              doneMap={progress.done}
              pickedMap={progress.picked}
              onPick={(choice) =>
                setProgress((p) => ({
                  ...p,
                  picked: { ...p.picked, [question.id]: choice },
                  done:
                    choice === question.correct_index
                      ? { ...p.done, [question.id]: true }
                      : p.done,
                }))
              }
              onToggleDone={() =>
                setProgress((p) => ({
                  ...p,
                  done: { ...p.done, [question.id]: !p.done[question.id] },
                }))
              }
              onMarkDone={() =>
                setProgress((p) => ({ ...p, done: { ...p.done, [question.id]: true } }))
              }
              boardEpoch={boardEpoch}
              onPrev={() => goToQuestion(qIndex - 1)}
              onNext={() => goToQuestion(qIndex + 1)}
              onJump={goToQuestion}
            />
          )}
        </main>
      </div>

      {tutorialOpen && <Tutorial onClose={closeTutorial} />}
      {splashOpen && <Splash />}
    </div>
  );
}

/* ---------------- Sidebar ---------------- */

function Sidebar({
  currentLessonId,
  done,
  doneCount,
  onOpenLesson,
  onHome,
  onResetProgress,
  onHowToUse,
}: {
  currentLessonId: string;
  done: Record<string, boolean>;
  doneCount: number;
  onOpenLesson: (id: string) => void;
  onHome: () => void;
  onResetProgress: () => void;
  onHowToUse: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const pct = Math.round((doneCount / TOTAL_QUESTIONS) * 100);
  return (
    <div className="flex h-full flex-col bg-[#131315] text-white">
      <div className="px-5 pt-safe">
        <button
          type="button"
          onClick={onHome}
          className="flex w-full items-center gap-3 rounded-2xl py-5 text-left"
          aria-label="All lessons"
        >
          <img
            src={omarLogoMarkWhite}
            alt=""
            width={720}
            height={322}
            className="w-[84px] shrink-0"
          />
          <span>
            <span className="block text-base leading-tight font-bold">Mathematics (I)</span>
            <span className="block text-xs text-white/55">
              {TOTAL_QUESTIONS} questions · {LESSONS.length} lessons
            </span>
          </span>
        </button>
        <div className="rounded-2xl bg-white/[0.06] p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold tracking-wider text-white/55 uppercase">
              Your progress
            </span>
            <span className="text-sm font-bold">
              {doneCount}
              <span className="text-white/50"> / {TOTAL_QUESTIONS}</span>
            </span>
          </div>
          <div
            className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/12"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Overall progress"
          >
            <div
              className="h-full rounded-full bg-[#8aaddb] transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-white/55">
            {pct}% of the course solved · saved in this browser
          </p>
        </div>
      </div>

      <nav aria-label="Lessons" className="mt-4 flex-1 overflow-y-auto px-3 pb-3">
        <p className="px-2 pt-1 pb-2 text-[11px] font-bold tracking-[0.16em] text-white/40 uppercase">
          Lessons
        </p>
        <ul className="space-y-1">
          {LESSONS.map((l, i) => {
            const doneInLesson = l.questions.filter((q) => done[q.id]).length;
            const active = l.id === currentLessonId;
            return (
              <li key={l.id}>
                <button
                  type="button"
                  onClick={() => onOpenLesson(l.id)}
                  aria-current={active ? "true" : undefined}
                  className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${
                    active ? "bg-white text-[#131315]" : "text-white/85 hover:bg-white/[0.07]"
                  }`}
                >
                  <span className="flex w-full items-baseline gap-2.5">
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        active ? "text-[#2f5aa8]" : "text-[#8aaddb]"
                      }`}
                    >
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm leading-snug font-semibold whitespace-normal">
                        {l.title}
                      </span>
                      <span
                        className={`mt-0.5 block text-xs ${active ? "text-[#6d6d74]" : "text-white/45"}`}
                      >
                        {doneInLesson}/{l.questions.length} done · pp. {l.sourcePages}
                      </span>
                    </span>
                    {doneInLesson === l.questions.length && (
                      <CircleCheck className="h-4 w-4 shrink-0 text-emerald-500" />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-white/10 px-5 py-4 pb-safe">
        <button
          type="button"
          onClick={onHowToUse}
          className="mb-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/[0.06] px-2 py-3 text-sm font-bold whitespace-nowrap text-white hover:bg-white/[0.1]"
        >
          <Lightbulb className="h-4 w-4 shrink-0 text-[#e3b9df]" />
          How to use
        </button>
        {confirmReset ? (
          <div>
            <p className="mb-2 text-center text-xs leading-relaxed text-white/60">
              Reset everything? This clears all your progress and your
              saved handwriting for every question, and restarts the
              intro — Tablet recommended + tutorial — on your next
              reload, like a first visit.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  onResetProgress();
                }}
                className="flex-1 rounded-xl bg-red-500 px-3 py-2.5 text-sm font-bold text-white hover:bg-red-400"
              >
                Yes, reset everything
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-xl bg-white/[0.06] px-3 py-2.5 text-sm font-semibold hover:bg-white/[0.1]"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="w-full rounded-xl px-3 py-2 text-center text-xs font-semibold text-white/45 hover:bg-white/[0.06] hover:text-white/80"
          >
            Reset progress
          </button>
        )}
        <p className="mt-3 text-center text-xs font-semibold text-white/40">
          Developed by Omar Wael Omar
        </p>
      </div>
    </div>
  );
}

/* ---------------- Home ---------------- */

function Home({
  done,
  doneCount,
  lastLesson,
  lastIndex,
  onOpenLesson,
  onContinue,
}: {
  done: Record<string, boolean>;
  doneCount: number;
  lastLesson: Lesson;
  lastIndex: number;
  onOpenLesson: (id: string, index?: number) => void;
  onContinue: () => void;
}) {
  const pct = Math.round((doneCount / TOTAL_QUESTIONS) * 100);
  return (
    <div>
      {/* Hero: Omar's logo front and center, in the site's own design. */}
      <section className="relative overflow-hidden rounded-3xl bg-white px-5 py-8 text-center shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:px-8 sm:py-10">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
        />
        <img
          src={omarLogo}
          alt="Omar Software Eng. logo"
          width={960}
          height={564}
          className="mx-auto w-[min(400px,82vw)]"
        />
        <p className="mt-4 text-base font-semibold text-[var(--dim)] italic sm:text-lg">
          Developed by Omar Wael Omar
        </p>
        <h1 className="mt-5 text-4xl font-extrabold tracking-tight sm:text-5xl">
          {BANK.subject}
        </h1>
        <p className="mt-2.5 text-base font-semibold text-[#2f5aa8] sm:text-lg">
          {TOTAL_QUESTIONS} questions · {LESSONS.length} lessons ·{" "}
          {BANK.source.replace(".pdf", "")} notes
        </p>
        <p className="mx-auto mt-3 max-w-2xl text-base text-[var(--dim)]">
          Every question, lesson by lesson — all the worked examples and problems
          from the course notes, in order. Write your steps on the smart board,
          compare them with the solution steps, and use the last-step choices
          for a quick self-test.
        </p>
      </section>

      <div className="mt-7 grid gap-4 sm:grid-cols-3">
        <div className="rounded-3xl bg-[#131315] p-5 text-white">
          <p className="text-xs font-semibold tracking-wider text-white/55 uppercase">Solved</p>
          <p className="mt-1.5 text-3xl font-extrabold">
            {doneCount}
            <span className="text-lg text-white/45"> / {TOTAL_QUESTIONS}</span>
          </p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-[#e3b9df]" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-white/55">{pct}% complete</p>
        </div>
        <div className="rounded-3xl bg-white p-5 shadow-[0_8px_30px_rgba(19,19,21,0.06)]">
          <p className="text-xs font-semibold tracking-wider text-[var(--dim)] uppercase">
            Lessons
          </p>
          <p className="mt-1.5 text-3xl font-extrabold">{LESSONS.length}</p>
          <p className="mt-2 text-xs text-[var(--dim)]">
            Differentiation through integration, in course order.
          </p>
        </div>
        <button
          type="button"
          onClick={onContinue}
          className="rounded-3xl bg-[#e9eff9] p-5 text-left transition-colors hover:bg-[#dde8f7]"
        >
          <p className="text-xs font-semibold tracking-wider text-[#2f5aa8] uppercase">
            {doneCount > 0 ? "Continue where you left off" : "Start here"}
          </p>
          <p className="mt-1.5 line-clamp-2 text-lg leading-snug font-bold">{lastLesson.title}</p>
          <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-[#2f5aa8]">
            Question {lastIndex + 1} of {lastLesson.questions.length}
            <ArrowRight className="h-4 w-4" />
          </p>
        </button>
      </div>

      <h2 className="mt-10 flex items-center gap-2 text-lg font-bold">
        <BookOpen className="h-5 w-5 text-[#2f5aa8]" /> Lessons
      </h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {LESSONS.map((l, i) => {
          const doneInLesson = l.questions.filter((q) => done[q.id]).length;
          const lpct = Math.round((doneInLesson / l.questions.length) * 100);
          return (
            <button
              key={l.id}
              type="button"
              onClick={() => onOpenLesson(l.id)}
              className="rounded-3xl bg-white p-5 text-left shadow-[0_8px_30px_rgba(19,19,21,0.05)] transition-shadow hover:shadow-[0_12px_36px_rgba(19,19,21,0.1)]"
            >
              <span className="flex items-start justify-between gap-3">
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold ${
                    i % 2 === 0 ? "bg-[#f7eaf5]" : "bg-[#e9eff9]"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="rounded-full bg-[#f2f2f4] px-2.5 py-1 text-xs font-semibold text-[var(--dim)]">
                  pp. {l.sourcePages}
                </span>
              </span>
              <span className="mt-3 block text-base leading-snug font-bold">{l.title}</span>
              <span className="mt-1 block text-sm text-[var(--dim)]">
                {l.questions.length} questions
                {doneInLesson > 0 && ` · ${doneInLesson} done`}
              </span>
              <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-[#eeeeF0]">
                <span
                  className="block h-full rounded-full bg-[#8aaddb]"
                  style={{ width: `${lpct}%` }}
                />
              </span>
            </button>
          );
        })}
      </div>

      <footer className="mt-12 border-t border-[var(--border)] pt-5 pb-safe text-center">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Developed by Omar Wael Omar
        </p>
      </footer>
    </div>
  );
}

/* ---------------- First-visit splash ---------------- */

// Shown once, for ~2 seconds, before the tutorial on a first visit —
// like the site loading. Then it disappears by itself.
function Splash() {
  return (
    <div
      role="status"
      aria-label="Tablet recommended"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#131315] px-6 text-center text-white"
    >
      <img
        src={omarLogoWhite}
        alt="Omar Software Eng. logo"
        width={960}
        height={559}
        className="w-[min(300px,78vw)]"
      />
      <p className="mt-6 text-sm font-bold tracking-[0.18em] text-white/55 uppercase">
        Mathematics (I)
      </p>
      <h1 className="mt-3 flex flex-col items-center gap-2 text-3xl font-extrabold tracking-tight sm:flex-row sm:gap-3 sm:text-4xl">
        <Tablet className="h-9 w-9 shrink-0 text-[#8aaddb] sm:h-10 sm:w-10" />
        Tablet recommended
      </h1>
      <p className="mt-3 max-w-sm text-base leading-relaxed text-white/65">
        Best with a tablet and stylus for writing your steps on the smart board.
      </p>
      <div
        className="mt-8 h-1.5 w-48 overflow-hidden rounded-full bg-white/15"
        aria-hidden="true"
      >
        <div className="splash-bar h-full rounded-full bg-[#8aaddb]" />
      </div>
      <p className="mt-10 text-xs font-semibold text-white/40">
        Developed by Omar Wael Omar
      </p>
    </div>
  );
}

/* ---------------- First-visit tutorial ---------------- */

const TUTORIAL_STEPS: {
  icon: typeof BookOpen;
  iconClass: string;
  title: string;
  body: string;
  points: string[];
}[] = [
  {
    icon: BookOpen,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "اختار الدرس",
    body: `كل أسئلة المنهج هنا: ${TOTAL_QUESTIONS} سؤال متقسمين على ${LESSONS.length} درس بترتيب المنهج.`,
    points: [
      "دوس على كارت الدرس، أو اختاره من قائمة الدروس.",
      "كل سؤال مكتوب مصدره ورقم صفحته في الـ PDF.",
      "تقدمك بيتحفظ على جهازك، فلو قفلت ورجعت هتكمل من آخر حتة وقفت عندها.",
    ],
  },
  {
    icon: PenLine,
    iconClass: "bg-[#e9eff9] text-[#2f5aa8]",
    title: "حل على السمارت بورد",
    body: "كل سؤال تحته بورد تكتب عليه خطواتك بإيدك، خطوة في كل سطر زي الورقة بالظبط.",
    points: [
      "بيشتغل بالقلم أو صباعك أو الماوس.",
      "خط إيدك بيتحفظ لوحده تلقائيًا لكل سؤال على جهازك: لو مشيت لسؤال تاني ورجعت، أو قفلت الموقع وفتحته، هتلاقي كتابتك زي ما سبتها بالظبط.",
      "فوق البورد هتلاقي ألوان وأحجام قلم وممحاة وتراجع ومسح.",
      "البورد أكبر من الشاشة: كبّر بالزوم (+ أو قرصة بصوبعين) واكتب، وبعدين صغّر وحرّك البورد بأداة الإيد أو بصوبعين وكمّل كتابة جنب اللي كتبته — الكتابة مش بتتمدد أبدًا.",
      "مش عايز الزوم يتحرك وانت بتكتب؟ دوس Lock zoom وهيتثبت. وتقدر تغير الخلفية (مربعات أو مسطرة أو سادة)، أو تدوس More space لو عايز بورد أطول.",
    ],
  },
  {
    icon: Eye,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "شوف خطوات الحل",
    body: "خلصت كتابة؟ تحت البورد على طول هتلاقي زرارين لعرض خطوات الحل.",
    points: [
      "دوس Show solution steps عشان خطوات الحل تظهر لك واحدة واحدة وتقارن كل خطوة بالسطر اللي كتبته على البورد.",
      "أو دوس Show all steps لو عايز الإجابة كلها والشكل النهائي على طول.",
      "لو زي بعض دوس My steps match فيتعلم السؤال Done، ولو غلطت دوس I made a mistake وصلّحها.",
    ],
  },
  {
    icon: ListChecks,
    iconClass: "bg-[#e9eff9] text-[#2f5aa8]",
    title: "اختيارات الخطوة الأخيرة",
    body: "تحت البورد في 4 اختيارات، دي أشكال الخطوة الأخيرة في الحل مش الإجابة النهائية.",
    points: [
      "اختار اللي خطواتك المفروض تخلص بيها، وهتعرف النتيجة على طول.",
      "واقف في حتة؟ دوس Hint فوق البورد هيديك تلميح يزقك لقدام.",
      "و Reveal expected final form بيوريك الشكل النهائي لما تحب تتأكد.",
    ],
  },
  {
    icon: CircleCheck,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "الـ Done والتقدم والتنقل",
    body: "الاختيار الصح، أو My steps match، أو زرار Mark as done — أي واحد فيهم بيعلم السؤال Done.",
    points: [
      "شريط تقدمك وعدد اللي خلصته في كل درس بيتحدثوا وانت بتحل.",
      "اتنقل بـ Previous و Next، أو دوس All questions عشان تقفز لأي سؤال في الدرس.",
      "Reset progress و How to use (الشرح ده) موجودين تحت في قائمة الدروس، والـ Reset بيمسح تقدمك وخط إيدك المحفوظ وبيرجع الموقع من الأول خالص زي أول مرة.",
    ],
  },
];

/* Small self-contained mock-UI visual for each tutorial step.
   Pure CSS/SVG in the site palette — no external images. */
function TutorialVisual({ step }: { step: number }) {
  const frame =
    "mt-4 overflow-hidden rounded-3xl border border-[var(--border)] bg-[#f8f8f8] p-4 sm:mt-5";
  if (step === 0) {
    // Lesson list mock
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="space-y-2">
          {[
            ["01", "Differentiation", "28 questions", "100%", true],
            ["02", "Derivatives of Trigonometric Functions", "26 questions", "35%", false],
            ["03", "Derivatives of Inverse Trigonometric Functions", "17 questions", "0%", false],
          ].map(([num, title, meta, width, active]) => (
            <div
              key={num as string}
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-2.5 ${
                active ? "bg-[#131315] text-white" : "bg-white"
              }`}
            >
              <span
                className={`text-xs font-extrabold tabular-nums ${
                  active ? "text-[#8aaddb]" : "text-[#2f5aa8]"
                }`}
              >
                {num}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{title}</span>
                <span
                  className={`block text-[11px] ${active ? "text-white/55" : "text-[var(--dim)]"}`}
                >
                  {meta}
                </span>
                <span
                  className={`mt-1.5 block h-1 overflow-hidden rounded-full ${
                    active ? "bg-white/20" : "bg-[#eeeeF0]"
                  }`}
                >
                  <span
                    className="block h-full rounded-full bg-[#8aaddb]"
                    style={{ width: width as string }}
                  />
                </span>
              </span>
              {active ? <CircleCheck className="h-5 w-5 shrink-0 text-emerald-400" /> : null}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (step === 1) {
    // Smart board mock with writing strokes
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="mb-2.5 flex items-center gap-2">
          <span className="h-5 w-5 rounded-full border-2 border-[#131315] bg-[#131315]" />
          <span className="h-5 w-5 rounded-full bg-[#2f5aa8]" />
          <span className="h-5 w-5 rounded-full bg-[#b04a9e]" />
          <span className="mx-1 h-5 w-px bg-[var(--border)]" />
          <PenLine className="h-4 w-4 text-[var(--dim)]" />
          <span className="text-xs font-semibold text-[var(--dim)]">Your steps — smart board</span>
        </div>
        <div className="board-grid relative h-28 overflow-hidden rounded-2xl border border-[var(--border)] sm:h-32">
          <svg viewBox="0 0 320 120" className="h-full w-full" role="presentation">
            <path
              d="M28 34 q10-16 18 0 q6 12 16 2 M78 30 l14 14 M92 30 L78 44 M104 36 h22 M140 26 q4 18 14 18 q12 0 10-16 M182 34 q12-8 20 2"
              fill="none"
              stroke="#131315"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M28 78 q12-14 22-2 q8 10 18 0 M84 72 h20 M118 66 q6 16 18 14 q10-2 8-14 M160 78 q14-10 24 0"
              fill="none"
              stroke="#2f5aa8"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M28 104 h64"
              fill="none"
              stroke="#b04a9e"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute right-3 bottom-2 rounded-lg bg-[#f7eaf5] px-2 py-0.5 text-xs font-bold">
            y′ = 6x
          </span>
        </div>
      </div>
    );
  }
  if (step === 2) {
    // Solution-steps self-check mock
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="rounded-2xl bg-[#e9eff9] p-3.5">
          <p className="flex items-center gap-2 text-sm font-extrabold">
            <ListChecks className="h-4 w-4 text-[#2f5aa8]" /> Solution steps
          </p>
          <ol className="mt-2.5 space-y-2">
            {["Differentiate term by term", "Power rule: 3x² → 6x", "Simplify the last line"].map(
              (line, i) => (
                <li key={line} className="flex items-center gap-2.5 text-sm font-medium">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white text-xs font-extrabold text-[#2f5aa8]">
                    {i + 1}
                  </span>
                  {line}
                  <Check className="ml-auto h-4 w-4 shrink-0 text-emerald-600" />
                </li>
              ),
            )}
          </ol>
          <div className="mt-3 flex gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white">
              <Check className="h-3.5 w-3.5" /> My steps match
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 py-2 text-xs font-bold text-red-800">
              <CircleX className="h-3.5 w-3.5" /> I made a mistake
            </span>
          </div>
        </div>
      </div>
    );
  }
  if (step === 3) {
    // Last-step choices mock
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="grid gap-2">
          {[
            ["A", "y′ = 6x + 2", false],
            ["B", "y′ = 3x + 5", false],
            ["C", "y′ = 6x + 5", true],
            ["D", "y′ = x² + 5", false],
          ].map(([letter, text, correct]) => (
            <div
              key={letter as string}
              className={`flex items-center gap-3 rounded-2xl border-2 px-3.5 py-2 ${
                correct ? "border-emerald-600 bg-emerald-50" : "border-[var(--border)] bg-white"
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold ${
                  correct ? "bg-emerald-600 text-white" : "bg-[#f2f2f4]"
                }`}
              >
                {letter}
              </span>
              <span className="text-sm font-semibold">{text}</span>
              {correct ? (
                <CircleCheck className="ml-auto h-5 w-5 shrink-0 text-emerald-600" />
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  }
  // Progress mock
  return (
    <div className={frame} aria-hidden="true" dir="ltr">
      <div className="rounded-2xl bg-[#131315] p-4 text-white">
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-bold tracking-wider text-white/55 uppercase">
            Your progress
          </span>
          <span className="text-sm font-extrabold tabular-nums">
            42 <span className="text-white/45">/ {TOTAL_QUESTIONS}</span>
          </span>
        </div>
        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-white/15">
          <div className="h-full w-[12%] rounded-full bg-[#e3b9df]" />
        </div>
        <p className="mt-2 text-xs text-white/55">12% of the course solved</p>
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-xs font-bold">
          <ChevronLeft className="h-3.5 w-3.5" /> Previous
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white">
          <Check className="h-3.5 w-3.5" /> Done
        </span>
        <span className="ml-auto inline-flex items-center gap-1 rounded-xl bg-[#131315] px-3 py-2 text-xs font-bold text-white">
          Next question <ChevronRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </div>
  );
}

function Tutorial({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const total = TUTORIAL_STEPS.length;
  const current = TUTORIAL_STEPS[step] ?? TUTORIAL_STEPS[0];
  const isLast = step === total - 1;

  // Escape closes the guide, same as Skip.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!current) return null;
  const Icon = current.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center sm:p-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="إزاي تستخدم الموقع؟"
        dir="rtl"
        lang="ar"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 sm:px-8 sm:pt-8">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-extrabold text-[#2f5aa8]">إزاي تستخدم الموقع؟</p>
            <span className="rounded-full bg-[#f2f2f4] px-3 py-1 text-xs font-bold tabular-nums">
              خطوة {step + 1} من {total}
            </span>
          </div>

          <div className="mt-4 sm:mt-5">
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-2xl sm:h-14 sm:w-14 ${current.iconClass}`}
            >
              <Icon className="h-6 w-6 sm:h-7 sm:w-7" />
            </span>
            <h2 className="mt-3 text-2xl font-extrabold tracking-tight sm:mt-4 sm:text-3xl">
              {current.title}
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-[var(--dim)] sm:mt-2.5 sm:text-base">
              {current.body}
            </p>
            <TutorialVisual step={step} />
            <ul className="mt-4 space-y-2 sm:space-y-2.5">
              {current.points.map((point) => (
                <li
                  key={point}
                  className="flex items-start gap-2.5 text-[15px] leading-relaxed"
                >
                  <Check className="mt-1 h-5 w-5 shrink-0 text-[#2f5aa8]" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="shrink-0 border-t border-[var(--border)] px-5 pt-3 pb-safe sm:px-8 sm:pt-4">
          <div className="pb-4 sm:pb-6">
          <div className="mb-2 flex items-center justify-center gap-1 sm:mb-3" aria-label="تقدم الشرح">
            {TUTORIAL_STEPS.map((s, i) => (
              <button
                key={s.title}
                type="button"
                onClick={() => setStep(i)}
                aria-label={`روح لخطوة ${i + 1}: ${s.title}`}
                aria-current={i === step ? "step" : undefined}
                className="flex h-7 items-center justify-center px-1.5 sm:h-8"
              >
                <span
                  className={`h-2.5 rounded-full transition-all ${
                    i === step ? "w-8 bg-[#131315]" : "w-2.5 bg-[#d8d8dc]"
                  }`}
                />
              </button>
            ))}
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setStep((n) => Math.max(0, n - 1))}
              disabled={step === 0}
              className="inline-flex h-12 items-center justify-center gap-1.5 rounded-2xl border border-[var(--border)] bg-white px-5 text-base font-bold disabled:opacity-35 sm:h-14"
            >
              <ChevronRight className="h-5 w-5" />
              اللي قبله
            </button>
            <button
              type="button"
              onClick={() => (isLast ? onClose() : setStep((n) => Math.min(total - 1, n + 1)))}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#131315] px-6 text-base font-bold text-white sm:h-14"
            >
              {isLast ? "يلا نبدأ" : "اللي بعده"}
              <ArrowLeft className="h-5 w-5" />
            </button>
          </div>

          {/* Skip stays big and unmissable on every step. */}
          <button
            type="button"
            onClick={onClose}
            className="mt-3 flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[#e3b9df] px-6 text-lg font-extrabold text-[#131315] transition-colors hover:bg-[#dcabd6]"
          >
            <SkipForward className="h-6 w-6 -scale-x-100" />
            تخطي الشرح
          </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Question view ---------------- */

function QuestionView({
  lesson,
  question,
  index,
  picked,
  isDone,
  doneMap,
  pickedMap,
  onPick,
  onToggleDone,
  onMarkDone,
  boardEpoch,
  onPrev,
  onNext,
  onJump,
}: {
  lesson: Lesson;
  question: Question;
  index: number;
  picked: number | undefined;
  isDone: boolean;
  doneMap: Record<string, boolean>;
  pickedMap: Record<string, number>;
  onPick: (choice: number) => void;
  onToggleDone: () => void;
  onMarkDone: () => void;
  boardEpoch: number;
  onPrev: () => void;
  onNext: () => void;
  onJump: (index: number) => void;
}) {
  const [hintOpen, setHintOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  // Solution steps are revealed directly under the board — one at a
  // time, or all at once with Show all steps — and the student
  // self-assesses against their own board working. stepsShown counts
  // checkpoints revealed; checkpoints.length + 1 means the final form
  // is shown too.
  const [stepsShown, setStepsShown] = useState(0);
  const [selfAssessed, setSelfAssessed] = useState<"match" | "mistake" | null>(null);

  const total = lesson.questions.length;
  const pickedCorrect = picked !== undefined && picked === question.correct_index;
  const pickedWrong = picked !== undefined && picked !== question.correct_index;

  const selfAssess = (result: "match" | "mistake") => {
    setSelfAssessed(result);
    if (result === "match") {
      onMarkDone();
    } else if (isDone) {
      // "I made a mistake" keeps the question open, not Done.
      onToggleDone();
    }
  };

  // Arrow-key navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" && index < total - 1) onNext();
      if (e.key === "ArrowLeft" && index > 0) onPrev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, total, onNext, onPrev]);

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-bold tracking-[0.16em] text-[#2f5aa8] uppercase">
          {lesson.title}
        </p>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#f7eaf5] px-3 py-1 text-xs font-bold">
            {question.source}
          </span>
          <span className="rounded-full bg-[#e9eff9] px-3 py-1 text-xs font-bold">
            PDF p. {question.page}
          </span>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-bold shadow-sm">
            Question {index + 1} / {total}
          </span>
        </span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#e8e8ea]">
        <div
          className="h-full rounded-full bg-[#8aaddb] transition-all"
          style={{ width: `${((index + 1) / total) * 100}%` }}
        />
      </div>

      {/* Question card */}
      <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <p className="text-base font-semibold">{question.instruction}</p>
        <div className="mt-3 text-[#131315]">
          <Tex latex={question.prompt_latex} display className="text-lg sm:text-xl" />
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setHintOpen((v) => !v)}
            aria-expanded={hintOpen}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-semibold hover:bg-[#f7eaf5]"
          >
            <Lightbulb className="h-4 w-4 text-[#b04a9e]" />
            {hintOpen ? "Hide hint" : "Hint"}
          </button>
          <button
            type="button"
            onClick={onToggleDone}
            aria-pressed={isDone}
            className={`inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${
              isDone
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-[var(--border)] bg-white hover:bg-[#f2f2f4]"
            }`}
          >
            <Check className="h-4 w-4" />
            {isDone ? "Done" : "Mark as done"}
          </button>
          <button
            type="button"
            onClick={() => setIndexOpen((v) => !v)}
            aria-expanded={indexOpen}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-semibold hover:bg-[#e9eff9]"
          >
            <LayoutGrid className="h-4 w-4 text-[#2f5aa8]" />
            All questions
          </button>
        </div>
        {hintOpen && (
          <p className="mt-4 rounded-2xl bg-[#f7eaf5] px-4 py-3 text-sm leading-relaxed">
            <span className="font-bold">Hint: </span>
            {question.hint}
          </p>
        )}
        {indexOpen && (
          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold tracking-wider text-[var(--dim)] uppercase">
              {lesson.title} — jump to a question
            </p>
            <div className="flex flex-wrap gap-1.5">
              {lesson.questions.map((q, i) => {
                const state = doneMap[q.id]
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : pickedMap[q.id] !== undefined && pickedMap[q.id] !== q.correct_index
                    ? "bg-red-50 text-red-700 border-red-200"
                    : "bg-white text-[#131315] border-[var(--border)]";
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onJump(i)}
                    aria-label={`Go to question ${i + 1}, ${q.source}${doneMap[q.id] ? ", done" : ""}`}
                    aria-current={i === index ? "true" : undefined}
                    className={`h-10 w-10 rounded-xl border text-sm font-bold tabular-nums ${state} ${
                      i === index ? "ring-2 ring-[#131315] ring-offset-1" : ""
                    }`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Working surface */}
      <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Tablet className="h-5 w-5 text-[#b04a9e]" /> Your steps — smart board
          </h2>
        </div>

        <Board questionId={question.id} epoch={boardEpoch} />

        <SolutionStepsPanel
          question={question}
          stepsShown={stepsShown}
          onShowNext={() =>
            setStepsShown((n) => Math.min(n + 1, question.checkpoints.length + 1))
          }
          onShowAll={() => setStepsShown(question.checkpoints.length + 1)}
          selfAssessed={selfAssessed}
          onSelfAssess={selfAssess}
        />
      </section>

      {/* Last-step choices */}
      <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <ListChecks className="h-5 w-5 text-[#2f5aa8]" />
          Quick check — which last step is correct?
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          These are forms of the last working step, not the final answer. Pick the one your
          working should end with.
        </p>
        <div className="mt-4 grid gap-3">
          {question.last_step_choices.map((choice, i) => {
            const isPicked = picked === i;
            const isCorrect = i === question.correct_index;
            const showCorrect = (pickedCorrect || revealed) && isCorrect;
            const showWrong = isPicked && !isCorrect;
            return (
              <button
                key={i}
                type="button"
                onClick={() => onPick(i)}
                aria-pressed={isPicked}
                aria-label={`Choice ${LETTERS[i]}`}
                className={`flex items-start gap-3 rounded-2xl border-2 px-4 py-4 text-left transition-colors ${
                  showCorrect
                    ? "border-emerald-600 bg-emerald-50"
                    : showWrong
                      ? "border-red-400 bg-red-50"
                      : isPicked
                        ? "border-[#131315] bg-[#f8f8f8]"
                        : "border-[var(--border)] bg-white hover:border-[#8aaddb] hover:bg-[#fbfcfe]"
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold ${
                    showCorrect
                      ? "bg-emerald-600 text-white"
                      : showWrong
                        ? "bg-red-500 text-white"
                        : "bg-[#f2f2f4]"
                  }`}
                >
                  {LETTERS[i]}
                </span>
                <span className="tex-choice min-w-0 flex-1 overflow-hidden pt-1">
                  <Tex latex={choice} fit />
                </span>
                {showCorrect && <CircleCheck className="mt-1 h-5 w-5 shrink-0 text-emerald-600" />}
                {showWrong && <CircleX className="mt-1 h-5 w-5 shrink-0 text-red-500" />}
              </button>
            );
          })}
        </div>

        {pickedCorrect && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900"
          >
            <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
            Correct last step. That is exactly where the working should land.
          </p>
        )}
        {pickedWrong && !revealed && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-900"
          >
            <CircleX className="mt-0.5 h-4 w-4 shrink-0" />
            Not that one — check the sign / power / coefficient in your last line and try
            again, or open the hint.
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!revealed ? (
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-semibold hover:bg-[#f2f2f4]"
            >
              <Eye className="h-4 w-4" /> Reveal expected final form
            </button>
          ) : (
            <div className="w-full rounded-2xl bg-[#131315] px-5 py-4 text-white">
              <p className="text-xs font-bold tracking-wider text-white/55 uppercase">
                Expected final form
              </p>
              <div className="mt-1.5 overflow-x-auto [&_.katex]:text-white">
                <Tex latex={question.expected_final_latex} display />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Prev / next */}
      <nav aria-label="Question navigation" className="mt-6 flex items-center gap-3 pb-safe">
        <button
          type="button"
          onClick={onPrev}
          disabled={index === 0}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-4 text-sm font-bold disabled:opacity-35 sm:flex-none sm:px-6"
        >
          <ChevronLeft className="h-5 w-5" /> Previous
        </button>
        <span className="hidden text-sm font-semibold text-[var(--dim)] tabular-nums sm:block">
          {index + 1} / {total}
        </span>
        <button
          type="button"
          onClick={onNext}
          disabled={index === total - 1}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#131315] px-4 text-sm font-bold text-white disabled:opacity-35 sm:ml-auto sm:flex-none sm:px-6"
        >
          {index === total - 1 ? "Last question" : "Next question"}
          <ChevronRight className="h-5 w-5" />
        </button>
      </nav>
      {index === total - 1 && (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-[#2f5aa8]">
          <Flag className="h-4 w-4" /> End of {lesson.title} — pick the next lesson from the
          menu.
        </p>
      )}
    </div>
  );
}

/* ---------------- Solution steps (shown directly under the board) ---------------- */

// Checkpoints mix English wording with LaTeX fragments, e.g.
// "Chain factor 6x^5 from x^6-2" or "\frac{d}{dx}\log_a(u)=...".
// Wrap English words in \text{...} so KaTeX renders the math properly
// and the words as readable text (Tex then splits them into wrapping
// text + inline math). Math function names and differentials stay math.
const MATH_WORDS = new Set([
  "sin", "cos", "tan", "sec", "csc", "cot", "sinh", "cosh", "tanh",
  "sech", "cosech", "ln", "log", "exp", "sqrt", "lim", "max", "min",
  "dy", "dx", "du", "dt", "dz", "dv", "dw", "dr",
]);

function wrapEnglishWords(source: string): string {
  return source
    .split(/(\\(?:text|textbf|operatorname)\{[^}]*\})/g)
    .map((part) => {
      if (/^\\(?:text|textbf|operatorname)\{/.test(part)) return part;
      return part.replace(
        /(\s*)([A-Za-z]{2,}(?:-[A-Za-z]+)*)(\s*)/g,
        (match, pre: string, word: string, post: string, offset: number, whole: string) => {
          // A word right after a backslash is a LaTeX command name.
          if (!pre && offset > 0 && whole[offset - 1] === "\\") return match;
          if (MATH_WORDS.has(word.toLowerCase())) return match;
          return `\\text{${pre}${word}${post}}`;
        },
      );
    })
    .join("");
}

function CheckpointText({ text }: { text: string }) {
  const wrapped = wrapEnglishWords(text);
  if (wrapped.includes("\\text{")) {
    // Wording + inline math: wraps like a sentence on a phone.
    return <Tex latex={wrapped} />;
  }
  // Pure math: shrink to fit the card instead of overflowing it.
  return <Tex latex={text} fit />;
}

function SolutionStepsPanel({
  question,
  stepsShown,
  onShowNext,
  onShowAll,
  selfAssessed,
  onSelfAssess,
}: {
  question: Question;
  stepsShown: number;
  onShowNext: () => void;
  onShowAll: () => void;
  selfAssessed: "match" | "mistake" | null;
  onSelfAssess: (result: "match" | "mistake") => void;
}) {
  const totalSteps = question.checkpoints.length;
  const finalShown = stepsShown > totalSteps;
  return (
    <div
      className="mt-5 rounded-2xl border border-[#c9d9f2] bg-[#e9eff9] px-5 py-4 text-[#131315]"
      role="status"
    >
      <p className="flex items-center gap-2 text-base font-extrabold">
        <ListChecks className="h-5 w-5 shrink-0 text-[#2f5aa8]" />
        Solution steps
      </p>
      <p className="mt-2 text-sm leading-relaxed">
        Reveal the solution steps one at a time and compare each line with your
        working on the board above, or show them all at once if you just want
        the answer.
      </p>

      {stepsShown > 0 && (
        <ol className="mt-4 space-y-3">
          {question.checkpoints.slice(0, Math.min(stepsShown, totalSteps)).map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-sm font-extrabold text-[#2f5aa8]">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 pt-0.5 text-[15px] leading-relaxed font-medium">
                <CheckpointText text={step} />
              </span>
            </li>
          ))}
        </ol>
      )}

      {finalShown && (
        <div className="mt-4 rounded-2xl bg-[#131315] px-5 py-4 text-white">
          <p className="text-xs font-bold tracking-wider text-white/55 uppercase">
            Expected final form
          </p>
          <div className="mt-1.5 overflow-x-auto [&_.katex]:text-white">
            <Tex latex={question.expected_final_latex} display />
          </div>
        </div>
      )}

      {!finalShown && (
        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onShowNext}
            className="inline-flex min-h-12 flex-1 basis-0 items-center justify-center gap-1.5 rounded-2xl bg-[#131315] px-3 py-3 text-center text-sm leading-snug font-bold text-white sm:flex-none sm:gap-2 sm:px-6 sm:text-base"
          >
            <Eye className="h-5 w-5 shrink-0" />
            {stepsShown === 0
              ? "Show solution steps"
              : stepsShown < totalSteps
                ? `Show next step (${stepsShown} of ${totalSteps} shown)`
                : "Show final form"}
          </button>
          {stepsShown < totalSteps && (
            <button
              type="button"
              onClick={onShowAll}
              className="inline-flex min-h-12 flex-1 basis-0 items-center justify-center gap-1.5 rounded-2xl border-2 border-[#131315] bg-white px-3 py-3 text-center text-sm leading-snug font-bold text-[#131315] hover:bg-[#f7eaf5] sm:flex-none sm:gap-2 sm:px-6 sm:text-base"
            >
              <ListChecks className="h-5 w-5 shrink-0" />
              Show all steps
            </button>
          )}
        </div>
      )}

      {finalShown && (
        <div className="mt-5">
          <p className="text-sm font-bold">How did your working compare?</p>
          <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => onSelfAssess("match")}
              aria-pressed={selfAssessed === "match"}
              className={`inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border-2 px-5 text-sm font-bold sm:flex-none ${
                selfAssessed === "match"
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-emerald-600 bg-white text-emerald-800 hover:bg-emerald-50"
              }`}
            >
              <Check className="h-5 w-5" /> My steps match
            </button>
            <button
              type="button"
              onClick={() => onSelfAssess("mistake")}
              aria-pressed={selfAssessed === "mistake"}
              className={`inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border-2 px-5 text-sm font-bold sm:flex-none ${
                selfAssessed === "mistake"
                  ? "border-red-500 bg-red-500 text-white"
                  : "border-red-300 bg-white text-red-800 hover:bg-red-50"
              }`}
            >
              <CircleX className="h-5 w-5" /> I made a mistake
            </button>
          </div>
          {selfAssessed === "match" && (
            <p className="mt-3 flex items-start gap-2 text-sm font-semibold text-emerald-900">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
              Marked as Done. Nice work — move on to the next question.
            </p>
          )}
          {selfAssessed === "mistake" && (
            <p className="mt-3 flex items-start gap-2 text-sm font-semibold text-red-900">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              Kept open. Fix the step where yours first differs from the solution, then try
              the last-step choices below.
            </p>
          )}
        </div>
      )}
    </div>
  );
}


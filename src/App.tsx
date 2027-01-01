import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  Eye,
  FileText,
  Flag,
  Folder,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Lock,
  Menu,
  PenLine,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  SkipForward,
  Tablet,
  Timer,
  Trash2,
  Trophy,
  Users,
  Zap,
} from "lucide-react";
import { BANK, LESSONS, TOTAL_QUESTIONS, type Lesson, type Question } from "./data/bank";
import { Tex } from "./components/Tex";
import { Board } from "./components/Board";
import { ExplanationPlayer } from "./components/ExplanationPlayer";
import { EXPLANATIONS } from "./data/explanations";
import { EXPLANATION_TOTALS } from "./data/explanation-manifest";
import {
  clearAllHandwriting,
  handwritingEpoch,
} from "./components/handwritingStorage";
// Omar's own logo (glasses OMAR mark), refreshed from his original
// "Omar Design" version to "Omar Software Eng." Self-hosted with a
// transparent background so it blends into the site palette.
import { omarLogo, omarLogoMarkWhite, omarLogoWhite } from "./assets/logos";

// Click counters for Omar's personal-site dashboard (Abacus counter API).
// EXPORT-ONLY: this fetch must NOT be added to the Muse Space copy, which
// keeps zero external requests so sharing stays unblocked. Fire-and-forget:
// never blocks the button, fails silently offline.
const COUNTER_NAMESPACE = "omar-math1-od6kksn1zj";
function countClick(counter: "tutorial-skip" | "start-solving") {
  try {
    void fetch(
      `https://abacus.jasoncameron.dev/hit/${COUNTER_NAMESPACE}/${counter}`,
      { keepalive: true },
    ).catch(() => {});
  } catch {
    /* ignore */
  }
}

/* ---------------- Missed Questions + Common Mistakes ----------------
   Missed Questions is local only: question ids the visitor got wrong
   (wrong last-step choice, including Final Boss wrong answers),
   saved in this browser under
   their own key — progress and handwriting keys are untouched.
   Getting a missed question right removes it (mastered).

   Common Mistakes (غلطات الناس) aggregates wrong answers across
   visitors in a packed blob on keyvalue.immanuel.co (anonymous
   app key, no account): one character per question — its index in
   the alphabet below is how many devices got it wrong (capped at
   63) — in fixed question order (LESSONS order; append new
   questions at the end, never reorder, or counts shift). The value
   travels in the URL path, which caps it around 220 characters, so
   the blob is split into shards of 178 questions read in parallel
   (2 requests total, replacing the old 355-request Abacus scan
   that tripped its 30-req/10s rate limit). A wrong answer does a
   read-modify-write of its shard (races are acceptable at this
   scale), at most once per device per question ever (a
   localStorage counted-set dedupes), fire-and-forget and silent on
   failure. No personal data is sent. EXPORT-ONLY like countClick
   above: the Muse Space copy must NOT fetch this blob (zero
   external requests there); its Common Mistakes section just
   points at the live site. */
const MISSED_STORAGE_KEY = "math1-question-bank:missed:v1";
const WRONG_COUNTED_KEY = "math1-question-bank:wrong-counted:v1";
const COMMON_CACHE_KEY = "math1-question-bank:common-cache:v1";
const COMMON_APP_KEY = "ct7r64l6";
const COMMON_SHARD_SIZE = 178;
const COMMON_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const COMMON_MIN_COUNT = 2; // more than one person/device

const QUESTION_LOOKUP = new Map<string, { lesson: Lesson; question: Question; index: number }>();
const QUESTION_ORDER: string[] = [];
for (const lesson of LESSONS) {
  lesson.questions.forEach((question, index) => {
    QUESTION_LOOKUP.set(question.id, { lesson, question, index });
    QUESTION_ORDER.push(question.id);
  });
}
const COMMON_SHARDS = Math.ceil(QUESTION_ORDER.length / COMMON_SHARD_SIZE);

function loadIdList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    return data.filter(
      (id): id is string => typeof id === "string" && QUESTION_LOOKUP.has(id),
    );
  } catch {
    return [];
  }
}

function saveIdList(key: string, ids: string[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage unavailable — state still works for this visit */
  }
}

/* The blob service occasionally answers 503, so reads and writes
   retry a few times. A failed read must never be treated as an
   all-zero blob — that would wipe everyone else's counts on the
   next write — so callers only write after a successful read. */
async function commonFetch(url: string, init?: RequestInit): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status}`);
      if (res.status < 500) break;
    } catch (e) {
      lastError = e;
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError ?? new Error("fetch failed");
}

function commonShardUrl(shard: number): string {
  return `https://keyvalue.immanuel.co/api/KeyVal/GetValue/${COMMON_APP_KEY}/c${shard}`;
}

/* Read one shard as an array of counts. An empty value means the
   shard was never written (all zero); anything malformed throws so
   a write never builds on garbage. */
async function readCommonShard(shard: number): Promise<number[]> {
  const size = Math.min(
    COMMON_SHARD_SIZE,
    QUESTION_ORDER.length - shard * COMMON_SHARD_SIZE,
  );
  const res = await commonFetch(commonShardUrl(shard));
  const raw = (await res.json()) as unknown;
  if (raw === "" || raw === null) return new Array(size).fill(0);
  if (typeof raw !== "string") throw new Error("bad blob");
  const counts: number[] = [];
  for (let i = 0; i < size; i++) {
    const v = COMMON_ALPHABET.indexOf(raw[i] ?? "A");
    if (v < 0) throw new Error("bad blob");
    counts.push(v);
  }
  return counts;
}

async function writeCommonShard(shard: number, counts: number[]): Promise<void> {
  const packed = counts
    .map((n) => COMMON_ALPHABET[Math.min(n, COMMON_ALPHABET.length - 1)])
    .join("");
  /* Value travels in the path; the dummy body keeps the POST a
     simple request (no preflight) with a Content-Length, which
     this service requires. */
  await commonFetch(
    `https://keyvalue.immanuel.co/api/KeyVal/UpdateValue/${COMMON_APP_KEY}/c${shard}/${packed}`,
    { method: "POST", body: "x", keepalive: true },
  );
}

const wrongCountInFlight = new Set<string>();

/* Count this device once per question, ever, toward Common
   Mistakes. The device is only marked counted after the write
   lands, so a failed attempt can still count on a later mistake. */
function countWrongOnce(questionId: string) {
  try {
    if (wrongCountInFlight.has(questionId)) return;
    if (loadIdList(WRONG_COUNTED_KEY).includes(questionId)) return;
    const orderIndex = QUESTION_ORDER.indexOf(questionId);
    if (orderIndex < 0) return;
    wrongCountInFlight.add(questionId);
    void (async () => {
      try {
        const shard = Math.floor(orderIndex / COMMON_SHARD_SIZE);
        const counts = await readCommonShard(shard);
        const i = orderIndex % COMMON_SHARD_SIZE;
        counts[i] = Math.min((counts[i] ?? 0) + 1, COMMON_ALPHABET.length - 1);
        await writeCommonShard(shard, counts);
        saveIdList(WRONG_COUNTED_KEY, [
          ...loadIdList(WRONG_COUNTED_KEY),
          questionId,
        ]);
      } catch {
        /* silent — Common Mistakes is best-effort */
      } finally {
        wrongCountInFlight.delete(questionId);
      }
    })();
  } catch {
    /* ignore */
  }
}

interface CommonCache {
  at: number;
  counts: Record<string, number>;
}

function loadCommonCache(): CommonCache | null {
  try {
    const raw = window.localStorage.getItem(COMMON_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as { at?: unknown; counts?: unknown };
    if (typeof data.at !== "number" || !data.counts || typeof data.counts !== "object") {
      return null;
    }
    const counts: Record<string, number> = {};
    for (const [id, v] of Object.entries(data.counts as Record<string, unknown>)) {
      if (QUESTION_LOOKUP.has(id) && typeof v === "number" && v > 0) counts[id] = v;
    }
    return { at: data.at, counts };
  } catch {
    return null;
  }
}

/* All counts in COMMON_SHARDS parallel requests (currently 2),
   instead of one request per question. Throws only if a shard
   cannot be read after retries — the caller then keeps showing
   the cached list and reports the failure honestly. */
async function fetchCommonCounts(): Promise<Record<string, number>> {
  const shards = await Promise.all(
    Array.from({ length: COMMON_SHARDS }, (_, shard) =>
      readCommonShard(shard),
    ),
  );
  const counts: Record<string, number> = {};
  shards.forEach((shardCounts, shard) => {
    shardCounts.forEach((n, i) => {
      if (n > 0) {
        const id = QUESTION_ORDER[shard * COMMON_SHARD_SIZE + i];
        if (id) counts[id] = n;
      }
    });
  });
  return counts;
}

type ReviewKind = "missed" | "common" | "cheated";
interface ReviewState {
  kind: ReviewKind;
  ids: string[];
  index: number;
}

interface Progress {
  done: Record<string, boolean>;
  picked: Record<string, number>;
  /* Yellow «مستعجل» state: explanation watched via the urgent button
     before solving. Neither correct nor wrong, not Done; a later real
     pick clears it to green/red. */
  peeked: Record<string, boolean>;
  /* Global smart-board collapse preference, all questions, persisted. */
  boardCollapsed: boolean;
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
    peeked: {},
    boardCollapsed: false,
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

    const peeked: Record<string, boolean> = {};
    if (data.peeked && typeof data.peeked === "object") {
      for (const [id, v] of Object.entries(data.peeked as Record<string, unknown>)) {
        // A real pick (or Done) outranks yellow — never downgrade.
        if (v === true && picked[id] === undefined && !done[id]) peeked[id] = true;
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
      progress: {
        done,
        picked,
        peeked,
        boardCollapsed: data.boardCollapsed === true,
        lessonId,
        qIndexByLesson,
      },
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

/* Last year's final exam is featured at the top, outside the course
   lessons folder; the 17 course lessons live inside the folder. */
const FEATURED_LESSON = LESSONS.find((l) => l.id === "final-exam") ?? null;
const COURSE_LESSONS = LESSONS.filter((l) => l.id !== "final-exam");
const COURSE_QUESTIONS = COURSE_LESSONS.reduce((n, l) => n + l.questions.length, 0);
const FEATURED_POINTS =
  FEATURED_LESSON?.questions.reduce((n, q) => n + (q.points ?? 0), 0) ?? 0;

/* The Watch explanation player for one question — embedded pilot data
   or the lazy per-question JSON. Keyed by question id so it resets
   whenever the question changes (lessons, Final Boss, review). */
function QuestionExplanation({
  questionId,
  locked,
  onUrgent,
}: {
  questionId: string;
  /* Video locked until the question is really solved; the urgent
     button still opens it and marks the question yellow. */
  locked?: boolean;
  onUrgent?: () => void;
}) {
  const explanation = EXPLANATIONS[questionId];
  if (explanation) {
    return (
      <ExplanationPlayer
        key={questionId}
        explanation={explanation}
        locked={locked}
        onUrgent={onUrgent}
      />
    );
  }
  const total = EXPLANATION_TOTALS[questionId];
  if (total) {
    return (
      <ExplanationPlayer
        key={questionId}
        questionId={questionId}
        totalHint={total}
        locked={locked}
        onUrgent={onUrgent}
      />
    );
  }
  return null;
}

/* Collapsible smart board: the toggle preference is global and
   persisted by the caller. The board stays mounted while collapsed
   (hidden), so handwriting and zoom/pan are exactly as left. */
function CollapsibleBoard({
  collapsed,
  onToggle,
  children,
}: {
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Tablet className="h-5 w-5 text-[#b04a9e]" /> Your steps — smart board
        </h2>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="ml-auto inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#f7eaf5]"
        >
          <ChevronDown
            className={`h-4 w-4 transition-transform ${collapsed ? "" : "rotate-180"}`}
          />
          {collapsed ? "Expand board" : "Collapse board"}
        </button>
      </div>
      <div hidden={collapsed}>{children}</div>
      {collapsed && (
        <p className="rounded-2xl bg-[#f8f8f8] px-4 py-3 text-sm font-semibold text-[var(--dim)]">
          Board collapsed — your writing is saved. Expand it any time; this
          choice is remembered on every question.
        </p>
      )}
    </div>
  );
}

/* ---------------- Final Boss — 20-Question Blitz ----------------
   A quick random exam over the whole curriculum: one random question
   from every lesson, plus extra random questions from random lessons
   to reach 20, all shuffled. No duplicates within an exam, and every
   new exam reshuffles. Exam answers live only in exam state — they
   never touch lesson progress, Done marks, or saved handwriting. */

const EXAM_SIZE = 20;
const EXAM_NAME = "Final Boss — 20-Question Blitz";

interface ExamItem {
  lesson: Lesson;
  question: Question;
}

interface ExamState {
  sessionId: string;
  items: ExamItem[];
  index: number;
  answers: (number | undefined)[];
  phase: "active" | "finished";
  startedAt: number;
  finishedElapsed: number | null;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

function generateExam(): ExamItem[] {
  const picked = new Set<string>();
  const items: ExamItem[] = [];
  // One random question from each lesson, so the whole curriculum is
  // covered every single time.
  for (const lesson of LESSONS) {
    const q = lesson.questions[
      Math.floor(Math.random() * lesson.questions.length)
    ] as Question;
    picked.add(q.id);
    items.push({ lesson, question: q });
  }
  // Extra random questions from random lessons to reach 20.
  const extraCount = Math.max(0, EXAM_SIZE - LESSONS.length);
  for (const lesson of shuffle(LESSONS).slice(0, extraCount)) {
    const pool = lesson.questions.filter((q) => !picked.has(q.id));
    const q = pool[Math.floor(Math.random() * pool.length)] as Question;
    picked.add(q.id);
    items.push({ lesson, question: q });
  }
  return shuffle(items);
}

// Best/last exam score, saved in this browser like progress is.
const EXAM_STORAGE_KEY = "math1-question-bank:exam:v1";

interface ExamScores {
  best: number;
  last: number;
  attempts: number;
}

function loadExamScores(): ExamScores | null {
  try {
    const raw = window.localStorage.getItem(EXAM_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, unknown>;
    const valid = (v: unknown): v is number =>
      typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= EXAM_SIZE;
    if (!valid(data.best) || !valid(data.last)) return null;
    return {
      best: data.best,
      last: data.last,
      attempts:
        typeof data.attempts === "number" && data.attempts > 0
          ? Math.floor(data.attempts)
          : 1,
    };
  } catch {
    return null;
  }
}

function saveExamScore(score: number): ExamScores {
  const prev = loadExamScores();
  const next: ExamScores = {
    best: Math.max(prev?.best ?? 0, score),
    last: score,
    attempts: (prev?.attempts ?? 0) + 1,
  };
  try {
    window.localStorage.setItem(EXAM_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable — the score still shows for this visit.
  }
  return next;
}

function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function App() {
  const [saved] = useState<SavedState>(loadSaved);
  const [progress, setProgress] = useState<Progress>(saved.progress);
  const [view, setView] = useState<"home" | "question" | "exam" | "missed" | "common" | "cheated">(saved.view);
  const [missedIds, setMissedIds] = useState<string[]>(() => loadIdList(MISSED_STORAGE_KEY));
  const [review, setReview] = useState<ReviewState | null>(null);
  // The random exam is separate from lesson progress: answers here
  // never mark anything Done or change saved handwriting.
  const [exam, setExam] = useState<ExamState | null>(null);
  const [examScores, setExamScores] = useState<ExamScores | null>(loadExamScores);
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
        // An in-progress exam is not resumed after a reload; only the
        // lesson position is.
        JSON.stringify({
          ...progress,
          view: view === "question" ? "question" : "home",
          tutorialSeen,
        }),
      );
    } catch {
      // Storage unavailable (private mode etc.) — progress still
      // works for this visit.
    }
  }, [progress, view, tutorialSeen]);

  useEffect(() => {
    saveIdList(MISSED_STORAGE_KEY, missedIds);
  }, [missedIds]);

  const recordMistake = useCallback((questionId: string) => {
    setMissedIds((ids) => (ids.includes(questionId) ? ids : [...ids, questionId]));
    countWrongOnce(questionId);
  }, []);

  const markMastered = useCallback((questionId: string) => {
    setMissedIds((ids) => ids.filter((id) => id !== questionId));
  }, []);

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

  // «أسئلة غشتها 😂»: currently-yellow (peeked, still unsolved)
  // questions, in lesson order. Derived from the existing peeked
  // status — no new storage; a real pick clears peeked, so the
  // question leaves the section by itself, and Reset (fresh
  // progress) empties it too.
  const peekedIds = useMemo(
    () =>
      LESSONS.flatMap((l) =>
        l.questions
          .filter(
            (q) =>
              progress.peeked[q.id] &&
              progress.picked[q.id] === undefined &&
              !progress.done[q.id],
          )
          .map((q) => q.id),
      ),
    [progress.peeked, progress.picked, progress.done],
  );

  const openLesson = useCallback((lessonId: string, index?: number) => {
    setReview(null);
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
    try {
      window.localStorage.removeItem(EXAM_STORAGE_KEY);
    } catch {
      // Storage unavailable — nothing to clear.
    }
    setExamScores(null);
    setExam(null);
    setMissedIds([]);
    setReview(null);
    setProgress(freshProgress());
    setTutorialSeen(false);
    setView("home");
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const startExam = useCallback(() => {
    setReview(null);
    setExam({
      sessionId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      items: generateExam(),
      index: 0,
      answers: Array.from({ length: EXAM_SIZE }, () => undefined),
      phase: "active",
      startedAt: Date.now(),
      finishedElapsed: null,
    });
    setView("exam");
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const finishExam = useCallback(() => {
      if (!exam || exam.phase !== "active") return;
      // Exact elapsed at the moment of submitting, including any time
      // spent on the unanswered-questions confirmation.
      const elapsed = (Date.now() - exam.startedAt) / 1000;
      const score = exam.items.reduce(
        (n, item, i) => n + (exam.answers[i] === item.question.correct_index ? 1 : 0),
        0,
      );
      // Wrong Final Boss answers join Missed Questions (and count
      // once toward Common Mistakes) so they can be reviewed with
      // their video explanations. Unanswered questions don't count.
      exam.items.forEach((item, i) => {
        const a = exam.answers[i];
        if (a !== undefined && a !== item.question.correct_index) {
          recordMistake(item.question.id);
        }
      });
      setExamScores(saveExamScore(score));
      setExam({ ...exam, phase: "finished", finishedElapsed: elapsed });
      window.scrollTo({ top: 0 });
    }, [exam, recordMistake]);

  const openSection = useCallback((kind: ReviewKind) => {
    setReview(null);
    setView(kind);
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const openReview = useCallback((kind: ReviewKind, ids: string[], index: number) => {
    setReview({ kind, ids, index });
    setView("question");
    setDrawerOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const reviewEntry = review ? QUESTION_LOOKUP.get(review.ids[review.index] ?? "") : undefined;

  const sidebar = (
    <Sidebar
      view={view}
      currentLessonId={lesson.id}
      done={progress.done}
      peeked={progress.peeked}
      doneCount={doneCount}
      examScores={examScores}
      missedCount={missedIds.length}
      cheatedCount={peekedIds.length}
      onStartExam={startExam}
      onOpenMissed={() => openSection("missed")}
      onOpenCommon={() => openSection("common")}
      onOpenCheated={() => openSection("cheated")}
      onOpenLesson={(id) => openLesson(id)}
      onHome={() => {
        setReview(null);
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
              {view === "missed"
                ? "Missed Questions"
                : view === "common"
                  ? "Common Mistakes · غلطات الناس"
                  : view === "cheated"
                    ? "أسئلة غشتها 😂"
                  : view === "question"
                    ? (reviewEntry?.lesson.title ?? lesson.title)
                    : view === "exam"
                      ? EXAM_NAME
                      : "Mathematics (I)"}
            </p>
            <p className="text-xs text-white/60">
              {view === "exam" && exam
                ? exam.phase === "finished"
                  ? "Exam finished — review your answers"
                  : `Question ${exam.index + 1} of ${EXAM_SIZE}`
                : `${doneCount} of ${TOTAL_QUESTIONS} done`}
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
              peeked={progress.peeked}
              doneCount={doneCount}
              lastLesson={lesson}
              lastIndex={qIndex}
              examScores={examScores}
              missedCount={missedIds.length}
              cheatedCount={peekedIds.length}
              onStartExam={startExam}
              onOpenMissed={() => openSection("missed")}
              onOpenCommon={() => openSection("common")}
              onOpenCheated={() => openSection("cheated")}
              onOpenLesson={openLesson}
              onContinue={() => openLesson(lesson.id)}
            />
          ) : view === "missed" ? (
            <MissedView
              missedIds={missedIds}
              onOpen={(ids, i) => openReview("missed", ids, i)}
              onClearAll={() => setMissedIds([])}
              onHome={() => setView("home")}
            />
          ) : view === "cheated" ? (
            <CheatedView
              peekedIds={peekedIds}
              onOpen={(ids, i) => openReview("cheated", ids, i)}
              onHome={() => setView("home")}
            />
          ) : view === "common" ? (
            <CommonView
              onOpen={(ids, i) => openReview("common", ids, i)}
              onHome={() => setView("home")}
            />
          ) : view === "exam" && exam ? (
            <ExamView
              exam={exam}
              examScores={examScores}
              boardEpoch={boardEpoch}
              boardCollapsed={progress.boardCollapsed}
              onToggleBoard={() =>
                setProgress((p) => ({ ...p, boardCollapsed: !p.boardCollapsed }))
              }
              onAnswer={(i, choice) =>
                setExam((e) =>
                  e
                    ? {
                        ...e,
                        answers: e.answers.map((a, j) => (j === i ? choice : a)),
                      }
                    : e,
                )
              }
              onIndex={(i) => {
                setExam((e) =>
                  e ? { ...e, index: Math.min(Math.max(0, i), EXAM_SIZE - 1) } : e,
                );
                window.scrollTo({ top: 0 });
              }}
              onFinish={finishExam}
              onNewExam={startExam}
              onHome={() => {
                setExam(null);
                setView("home");
                window.scrollTo({ top: 0 });
              }}
            />
          ) : (
            <QuestionView
              key={(reviewEntry?.question ?? question).id}
              lesson={reviewEntry?.lesson ?? lesson}
              question={reviewEntry?.question ?? question}
              index={review ? review.index : qIndex}
              navTotal={review ? review.ids.length : undefined}
              reviewLabel={
                review
                  ? review.kind === "missed"
                    ? "Missed Questions"
                    : review.kind === "cheated"
                      ? "أسئلة غشتها 😂"
                      : "Common Mistakes · غلطات الناس"
                  : undefined
              }
              onBack={
                review
                  ? () => {
                      setView(review.kind);
                      setReview(null);
                      window.scrollTo({ top: 0 });
                    }
                  : undefined
              }
              picked={progress.picked[(reviewEntry?.question ?? question).id]}
              isDone={!!progress.done[(reviewEntry?.question ?? question).id]}
              isPeeked={!!progress.peeked[(reviewEntry?.question ?? question).id]}
              doneMap={progress.done}
              pickedMap={progress.picked}
              peekedMap={progress.peeked}
              onPick={(choice) => {
                const q = reviewEntry?.question ?? question;
                setProgress((p) => {
                  const peeked = { ...p.peeked };
                  delete peeked[q.id];
                  return {
                    ...p,
                    picked: { ...p.picked, [q.id]: choice },
                    done: { ...p.done, [q.id]: choice === q.correct_index },
                    peeked,
                  };
                });
                if (choice === q.correct_index) markMastered(q.id);
                else recordMistake(q.id);
              }}
              onUrgent={() => {
                const q = reviewEntry?.question ?? question;
                // Yellow only — never downgrade a real correct/wrong.
                setProgress((p) =>
                  p.picked[q.id] !== undefined || p.done[q.id]
                    ? p
                    : { ...p, peeked: { ...p.peeked, [q.id]: true } },
                );
              }}
              boardEpoch={boardEpoch}
              boardCollapsed={progress.boardCollapsed}
              onToggleBoard={() =>
                setProgress((p) => ({ ...p, boardCollapsed: !p.boardCollapsed }))
              }
              onPrev={() =>
                review
                  ? setReview({ ...review, index: Math.max(0, review.index - 1) })
                  : goToQuestion(qIndex - 1)
              }
              onNext={() =>
                review
                  ? setReview({
                      ...review,
                      index: Math.min(review.ids.length - 1, review.index + 1),
                    })
                  : goToQuestion(qIndex + 1)
              }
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
  view,
  currentLessonId,
  done,
  peeked,
  doneCount,
  examScores,
  missedCount,
  cheatedCount,
  onStartExam,
  onOpenMissed,
  onOpenCommon,
  onOpenCheated,
  onOpenLesson,
  onHome,
  onResetProgress,
  onHowToUse,
}: {
  view: "home" | "question" | "exam" | "missed" | "common" | "cheated";
  currentLessonId: string;
  done: Record<string, boolean>;
  peeked: Record<string, boolean>;
  doneCount: number;
  examScores: ExamScores | null;
  missedCount: number;
  cheatedCount: number;
  onStartExam: () => void;
  onOpenMissed: () => void;
  onOpenCommon: () => void;
  onOpenCheated: () => void;
  onOpenLesson: (id: string) => void;
  onHome: () => void;
  onResetProgress: () => void;
  onHowToUse: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  // Course lessons live in a collapsible folder; it opens by itself
  // when you are inside a course lesson, and can be closed any time.
  // Open by default: with the folder closed at the bottom of the
  // sidebar, students could not find the course lessons at all.
  const [folderOpen, setFolderOpen] = useState(true);
  useEffect(() => {
    if (view === "question" && currentLessonId !== "final-exam") {
      setFolderOpen(true);
    }
  }, [view, currentLessonId]);
  const pct = Math.round((doneCount / TOTAL_QUESTIONS) * 100);
  const featuredDone = FEATURED_LESSON
    ? FEATURED_LESSON.questions.filter((q) => done[q.id]).length
    : 0;
  const courseDone = COURSE_LESSONS.reduce(
    (n, l) => n + l.questions.filter((q) => done[q.id]).length,
    0,
  );
  return (
    <div className="flex h-full flex-col bg-[#131315] text-white">
      <div className="min-h-0 flex-1 overflow-y-auto">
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
        <button
          type="button"
          onClick={onStartExam}
          className="mt-3 w-full rounded-2xl bg-[linear-gradient(120deg,#e3b9df,#8aaddb)] p-4 text-left text-[#131315] transition-opacity hover:opacity-90"
        >
          <span className="flex items-center gap-2 text-base leading-tight font-extrabold">
            <Zap className="h-5 w-5 shrink-0" />
            {EXAM_NAME}
          </span>
          <span className="mt-1 block text-xs leading-relaxed font-semibold text-[#131315]/70">
            20 random questions from all {LESSONS.length} lessons — a new mix
            every time.
            {examScores
              ? ` Best: ${examScores.best}/${EXAM_SIZE} · Last: ${examScores.last}/${EXAM_SIZE}`
              : ""}
          </span>
          <span className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#131315] px-3.5 py-2 text-sm font-bold text-white">
            Start the exam <ArrowRight className="h-4 w-4" />
          </span>
        </button>
        {FEATURED_LESSON && (
          <button
            type="button"
            onClick={() => onOpenLesson(FEATURED_LESSON.id)}
            aria-current={
              view === "question" && currentLessonId === FEATURED_LESSON.id
                ? "true"
                : undefined
            }
            className={`mt-3 w-full rounded-2xl border p-4 text-left transition-colors ${
              view === "question" && currentLessonId === FEATURED_LESSON.id
                ? "border-white bg-white text-[#131315]"
                : "border-[#e3b9df]/45 bg-[#e3b9df]/10 text-white hover:bg-[#e3b9df]/20"
            }`}
          >
            <span className="flex items-center gap-2">
              <FileText className="h-5 w-5 shrink-0 text-[#e3b9df]" />
              <span
                dir="rtl"
                lang="ar"
                className="min-w-0 flex-1 text-left text-base leading-tight font-extrabold"
              >
                {FEATURED_LESSON.title}
              </span>
            </span>
            <span
              className={`mt-1.5 block text-xs leading-relaxed font-semibold ${
                view === "question" && currentLessonId === FEATURED_LESSON.id
                  ? "text-[#6d6d74]"
                  : "text-white/60"
              }`}
            >
              Fall 2025 · {FEATURED_LESSON.questions.length} questions ·{" "}
              {FEATURED_POINTS} points · {featuredDone}/
              {FEATURED_LESSON.questions.length} done
            </span>
          </button>
        )}
      </div>

      <nav aria-label="Lessons" className="mt-4 px-3 pb-3">
        <button
          type="button"
          onClick={() => setFolderOpen((v) => !v)}
          aria-expanded={folderOpen}
          aria-label="Course lessons folder"
          className="flex w-full items-center gap-2.5 rounded-2xl border border-white/15 bg-white/[0.06] px-3.5 py-3 text-left hover:bg-white/[0.1]"
        >
          <Folder className="h-5 w-5 shrink-0 text-[#8aaddb]" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-extrabold">Course lessons</span>
            <span className="block text-xs text-white/45">
              {COURSE_LESSONS.length} lessons · {courseDone}/{COURSE_QUESTIONS} done
            </span>
          </span>
          <ChevronDown
            className={`h-5 w-5 shrink-0 text-white/50 transition-transform ${
              folderOpen ? "rotate-180" : ""
            }`}
          />
        </button>
        {folderOpen && (
        <ul className="mt-1 space-y-1">
          {COURSE_LESSONS.map((l, i) => {
            const doneInLesson = l.questions.filter((q) => done[q.id]).length;
            const peekedInLesson = l.questions.filter((q) => peeked[q.id]).length;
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
                        {doneInLesson}/{l.questions.length} done
                        {peekedInLesson > 0 && (
                          <span className="font-bold text-amber-400">
                            {" "}· {peekedInLesson} مستعجل
                          </span>
                        )}{" "}
                        · pp. {l.sourcePages}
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
        )}
      </nav>
      <div className="px-5 pb-4">
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenMissed}
            aria-current={view === "missed" ? "true" : undefined}
            className={`rounded-2xl border p-3 text-left transition-colors ${
              view === "missed"
                ? "border-white bg-white text-[#131315]"
                : "border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.1]"
            }`}
          >
            <span className="flex items-center gap-1.5 text-sm leading-tight font-extrabold">
              <CircleX className="h-4 w-4 shrink-0 text-[#e3b9df]" />
              Missed
              {missedCount > 0 && (
                <span className="ml-auto rounded-full bg-red-500 px-2 py-0.5 text-xs font-extrabold text-white tabular-nums">
                  {missedCount}
                </span>
              )}
            </span>
            <span className={`mt-1 block text-xs font-semibold ${view === "missed" ? "text-[#6d6d74]" : "text-white/55"}`}>
              Your wrong questions
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenCommon}
            aria-current={view === "common" ? "true" : undefined}
            className={`rounded-2xl border p-3 text-left transition-colors ${
              view === "common"
                ? "border-white bg-white text-[#131315]"
                : "border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.1]"
            }`}
          >
            <span className="flex items-center gap-1.5 text-sm leading-tight font-extrabold">
              <Users className="h-4 w-4 shrink-0 text-[#8aaddb]" />
              <span dir="rtl" lang="ar">غلطات الناس</span>
            </span>
            <span className={`mt-1 block text-xs font-semibold ${view === "common" ? "text-[#6d6d74]" : "text-white/55"}`}>
              Common mistakes
            </span>
          </button>
        </div>
        <button
          type="button"
          onClick={onOpenCheated}
          aria-current={view === "cheated" ? "true" : undefined}
          className={`mt-2 w-full rounded-2xl border p-3 text-left transition-colors ${
            view === "cheated"
              ? "border-white bg-white text-[#131315]"
              : "border-amber-400/40 bg-amber-400/10 text-white hover:bg-amber-400/20"
          }`}
        >
          <span className="flex items-center gap-1.5 text-sm leading-tight font-extrabold">
            <Eye className="h-4 w-4 shrink-0 text-amber-400" />
            <span dir="rtl" lang="ar">أسئلة غشتها 😂</span>
            {cheatedCount > 0 && (
              <span className="ml-auto rounded-full bg-amber-400 px-2 py-0.5 text-xs font-extrabold text-[#131315] tabular-nums">
                {cheatedCount}
              </span>
            )}
          </span>
          <span className={`mt-1 block text-xs font-semibold ${view === "cheated" ? "text-[#6d6d74]" : "text-white/55"}`}>
            Peeked the video, not solved yet
          </span>
        </button>
      </div>
      </div>

      <div className="shrink-0 border-t border-white/10 px-5 py-4 pb-safe">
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
              Reset everything? This clears all your progress, your
              Missed Questions and أسئلة غشتها 😂 lists, your saved handwriting for every
              question, and your Final Boss
              best score, and restarts the intro — Tablet recommended +
              tutorial — on your next reload, like a first visit.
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
  peeked,
  doneCount,
  lastLesson,
  lastIndex,
  examScores,
  missedCount,
  cheatedCount,
  onStartExam,
  onOpenMissed,
  onOpenCommon,
  onOpenCheated,
  onOpenLesson,
  onContinue,
}: {
  done: Record<string, boolean>;
  peeked: Record<string, boolean>;
  doneCount: number;
  lastLesson: Lesson;
  lastIndex: number;
  examScores: ExamScores | null;
  missedCount: number;
  cheatedCount: number;
  onStartExam: () => void;
  onOpenMissed: () => void;
  onOpenCommon: () => void;
  onOpenCheated: () => void;
  onOpenLesson: (id: string, index?: number) => void;
  onContinue: () => void;
}) {
  const pct = Math.round((doneCount / TOTAL_QUESTIONS) * 100);
  // Course lessons sit in a folder that starts closed, so the top of
  // the page stays Final Boss + last year's final exam.
  const [folderOpen, setFolderOpen] = useState(false);
  const featuredDone = FEATURED_LESSON
    ? FEATURED_LESSON.questions.filter((q) => done[q.id]).length
    : 0;
  const courseDone = COURSE_LESSONS.reduce(
    (n, l) => n + l.questions.filter((q) => done[q.id]).length,
    0,
  );
  const coursePct = Math.round((courseDone / COURSE_QUESTIONS) * 100);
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
          from the course notes, in order, plus last year's final exam right at
          the top. Write your steps on the smart board, compare them with the
          solution steps, and watch the video explanation for every question.
        </p>
      </section>

      {/* Final Boss exam: first and biggest after the hero. */}
      <section className="relative mt-7 overflow-hidden rounded-3xl bg-[#131315] px-5 py-7 text-white shadow-[0_16px_44px_rgba(19,19,21,0.22)] sm:px-8 sm:py-9">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
        />
        <div className="flex flex-wrap items-start gap-4 sm:gap-5">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#e3b9df,#8aaddb)] text-[#131315] sm:h-16 sm:w-16">
            <Zap className="h-8 w-8 sm:h-9 sm:w-9" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-xs font-extrabold tracking-[0.18em] text-[#e3b9df] uppercase">
              Quick random exam · Whole curriculum
            </p>
            <h2 className="mt-1.5 text-3xl leading-tight font-extrabold tracking-tight sm:text-4xl">
              {EXAM_NAME}
            </h2>
            <p className="mt-2.5 max-w-2xl text-base leading-relaxed text-white/70">
              One random question from every lesson, plus 2 extra —{" "}
              {EXAM_SIZE} questions that cover the whole curriculum in one
              fast run. Pick the correct last step, and if you get stuck the
              video explanation for that exact question is right there —
              during the exam and in the review after you submit. A new
              random mix every time.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold">
            {EXAM_SIZE} questions
          </span>
          <span className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold">
            All {LESSONS.length} lessons
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold">
            <Shuffle className="h-4 w-4 text-[#8aaddb]" /> Reshuffled every time
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold">
            <Play className="h-4 w-4 text-[#e3b9df]" /> Video explanation on
            every question
          </span>
          {examScores && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e3b9df] px-3.5 py-1.5 text-sm font-extrabold text-[#131315]">
              <Trophy className="h-4 w-4" /> Best: {examScores.best}/{EXAM_SIZE}
              <span className="font-bold text-[#131315]/60">
                · Last: {examScores.last}/{EXAM_SIZE}
              </span>
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onStartExam}
          className="mt-6 flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[linear-gradient(120deg,#e3b9df,#8aaddb)] px-6 text-lg font-extrabold text-[#131315] transition-opacity hover:opacity-90 sm:w-auto sm:min-w-72"
        >
          <Zap className="h-6 w-6" />
          Start the exam
          <ArrowRight className="h-5 w-5" />
        </button>
        <p className="mt-3.5 text-sm text-white/50">
          Prefer to revise slowly? Last year's final exam and all{" "}
          {TOTAL_QUESTIONS} questions are below, lesson by lesson — the exam
          never changes your progress or saved handwriting.
        </p>
      </section>

      {/* Last year's final exam: featured right under the Final Boss,
          outside the course-lessons folder. */}
      {FEATURED_LESSON && (
        <section className="relative mt-7 overflow-hidden rounded-3xl border-2 border-[#e3b9df] bg-white px-5 py-7 shadow-[0_16px_44px_rgba(176,74,158,0.14)] sm:px-8 sm:py-8">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
          />
          <div className="flex flex-wrap items-start gap-4 sm:gap-5">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#f7eaf5] text-[#b04a9e] sm:h-16 sm:w-16">
              <FileText className="h-8 w-8 sm:h-9 sm:w-9" />
            </span>
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-xs font-extrabold tracking-[0.18em] text-[#b04a9e] uppercase">
                Last year's final exam · Fall 2025
              </p>
              <h2
                dir="rtl"
                lang="ar"
                className="mt-1.5 text-left text-3xl leading-tight font-extrabold tracking-tight sm:text-4xl"
              >
                {FEATURED_LESSON.title}
              </h2>
              <p className="mt-2.5 max-w-2xl text-base leading-relaxed text-[var(--dim)]">
                The complete final exam from last year — 6 questions,{" "}
                {FEATURED_LESSON.questions.length} parts, {FEATURED_POINTS}{" "}
                points. Solve each part on the smart board, compare with the
                solution steps, and watch the video explanation for every
                part.
              </p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[#f7eaf5] px-3.5 py-1.5 text-sm font-bold">
              {FEATURED_LESSON.questions.length} questions
            </span>
            <span className="rounded-full bg-[#e9eff9] px-3.5 py-1.5 text-sm font-bold">
              {FEATURED_POINTS} points
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f2f2f4] px-3.5 py-1.5 text-sm font-bold">
              <Play className="h-4 w-4 text-[#b04a9e]" /> Video for every part
            </span>
            {featuredDone > 0 && (
              <span className="rounded-full bg-emerald-50 px-3.5 py-1.5 text-sm font-extrabold text-emerald-800">
                {featuredDone}/{FEATURED_LESSON.questions.length} done
              </span>
            )}
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#eeeeF0]">
            <div
              className="h-full rounded-full bg-[#e3b9df] transition-all"
              style={{
                width: `${Math.round(
                  (featuredDone / FEATURED_LESSON.questions.length) * 100,
                )}%`,
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => onOpenLesson(FEATURED_LESSON.id)}
            className="mt-6 flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[#131315] px-6 text-lg font-extrabold text-white transition-opacity hover:opacity-90 sm:w-auto sm:min-w-72"
          >
            <FileText className="h-6 w-6 text-[#e3b9df]" />
            {featuredDone > 0 ? "Continue the exam questions" : "Start the exam questions"}
            <ArrowRight className="h-5 w-5" />
          </button>
        </section>
      )}

      {/* Missed Questions + Common Mistakes + أسئلة غشتها 😂 */}
      <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <button
          type="button"
          onClick={onOpenMissed}
          className="relative overflow-hidden rounded-3xl bg-white p-5 text-left shadow-[0_10px_36px_rgba(19,19,21,0.06)] transition-shadow hover:shadow-[0_14px_40px_rgba(19,19,21,0.1)] sm:p-6"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-500">
              <CircleX className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-xl font-extrabold">
                Missed Questions
                {missedCount > 0 && (
                  <span className="rounded-full bg-red-500 px-2.5 py-0.5 text-xs font-extrabold text-white tabular-nums">
                    {missedCount}
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-sm text-[var(--dim)]">
                {missedCount > 0
                  ? "Questions you got wrong — solve them again, with the video explanation, until they stick."
                  : "Nothing here yet. Questions you get wrong will wait for you here to review them."}
              </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-[var(--dim)]" />
          </span>
        </button>
        <button
          type="button"
          onClick={onOpenCommon}
          className="relative overflow-hidden rounded-3xl bg-white p-5 text-left shadow-[0_10px_36px_rgba(19,19,21,0.06)] transition-shadow hover:shadow-[0_14px_40px_rgba(19,19,21,0.1)] sm:p-6"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e9eff9] text-[#2f5aa8]">
              <Users className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-xl font-extrabold">
                Common Mistakes
                <span dir="rtl" lang="ar" className="text-base font-extrabold text-[#2f5aa8]">
                  غلطات الناس
                </span>
              </span>
              <span className="mt-0.5 block text-sm text-[var(--dim)]">
                The questions students get wrong most — only ones missed by
                more than one person, updated every time you open it.
              </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-[var(--dim)]" />
          </span>
        </button>
        <button
          type="button"
          onClick={onOpenCheated}
          className="relative overflow-hidden rounded-3xl bg-white p-5 text-left shadow-[0_10px_36px_rgba(19,19,21,0.06)] transition-shadow hover:shadow-[0_14px_40px_rgba(19,19,21,0.1)] sm:p-6"
        >
          <span className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-500">
              <Eye className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-xl font-extrabold">
                <span dir="rtl" lang="ar">أسئلة غشتها 😂</span>
                {cheatedCount > 0 && (
                  <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-xs font-extrabold text-[#131315] tabular-nums">
                    {cheatedCount}
                  </span>
                )}
              </span>
              <span dir="rtl" lang="ar" className="mt-0.5 block text-left text-sm text-[var(--dim)]">
                {cheatedCount > 0
                  ? "الأسئلة المستعجلة اللي شفت شرحها قبل ما تحلها — ارجع حلها بنفسك عشان تتشال من هنا."
                  : "لسه مفيش حاجة هنا — أي سؤال تدوسله مستعجل وتشوف شرحه قبل ما تحله هيستناك هنا لحد ما تحله بجد."}
              </span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 text-[var(--dim)]" />
          </span>
        </button>
      </div>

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
            {COURSE_LESSONS.length} course lessons in the folder below, plus
            last year's final exam up top.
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

      {/* Course lessons folder: closed by default, one tap to open. */}
      <section className="mt-10 overflow-hidden rounded-3xl bg-white shadow-[0_10px_36px_rgba(19,19,21,0.06)]">
        <button
          type="button"
          onClick={() => setFolderOpen((v) => !v)}
          aria-expanded={folderOpen}
          aria-label="Course lessons folder"
          className="flex w-full items-center gap-4 px-5 py-5 text-left hover:bg-[#fbfcfe] sm:px-6"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e9eff9] text-[#2f5aa8]">
            <Folder className="h-6 w-6" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-lg font-extrabold">
              Course lessons
              <span className="shrink-0 rounded-full bg-[#e9eff9] px-2.5 py-0.5 text-xs font-extrabold whitespace-nowrap text-[#2f5aa8]">
                {COURSE_LESSONS.length} lessons
              </span>
            </span>
            <span className="mt-0.5 block text-sm text-[var(--dim)]">
              {COURSE_QUESTIONS} questions · {courseDone} done ({coursePct}%)
              {" — "}
              {folderOpen ? "tap to close the folder" : "tap to open the folder"}
            </span>
            <span className="mt-2.5 block h-1.5 overflow-hidden rounded-full bg-[#eeeeF0]">
              <span
                className="block h-full rounded-full bg-[#8aaddb] transition-all"
                style={{ width: `${coursePct}%` }}
              />
            </span>
          </span>
          <ChevronDown
            className={`h-6 w-6 shrink-0 text-[var(--dim)] transition-transform ${
              folderOpen ? "rotate-180" : ""
            }`}
          />
        </button>
        {folderOpen && (
      <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2 sm:px-6 sm:pb-6">
        {COURSE_LESSONS.map((l, i) => {
          const doneInLesson = l.questions.filter((q) => done[q.id]).length;
          const peekedInLesson = l.questions.filter((q) => peeked[q.id]).length;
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
                {peekedInLesson > 0 && (
                  <span className="font-bold text-amber-600">
                    {" "}· {peekedInLesson} مستعجل
                  </span>
                )}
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
        )}
      </section>

      <footer className="mt-12 border-t border-[var(--border)] pt-5 pb-safe text-center">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Developed by Omar Wael Omar
        </p>
      </footer>
    </div>
  );
}


/* ---------------- Missed Questions ---------------- */

function MissedView({
  missedIds,
  onOpen,
  onClearAll,
  onHome,
}: {
  missedIds: string[];
  onOpen: (ids: string[], index: number) => void;
  onClearAll: () => void;
  onHome: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  // Group by lesson, lessons in course order; flat ids in the same
  // order so review prev/next walks the list as shown.
  const groups = LESSONS.map((lesson) => ({
    lesson,
    entries: lesson.questions
      .map((question, index) => ({ question, index }))
      .filter(({ question }) => missedIds.includes(question.id)),
  })).filter((g) => g.entries.length > 0);
  const flatIds = groups.flatMap((g) => g.entries.map((e) => e.question.id));

  return (
    <div>
      <button
        type="button"
        onClick={onHome}
        className="mb-3 inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#f2f2f4]"
      >
        <ArrowLeft className="h-4 w-4" /> All lessons
      </button>
      <section className="relative overflow-hidden rounded-3xl bg-[#131315] px-5 py-7 text-white shadow-[0_16px_44px_rgba(19,19,21,0.22)] sm:px-8">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
        />
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-red-500/15 text-red-400">
            <CircleX className="h-8 w-8" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="flex flex-wrap items-center gap-2.5 text-3xl font-extrabold tracking-tight">
              Missed Questions
              {missedIds.length > 0 && (
                <span className="rounded-full bg-red-500 px-3 py-1 text-sm font-extrabold tabular-nums">
                  {missedIds.length}
                </span>
              )}
            </h1>
            <p className="mt-2 max-w-2xl text-base leading-relaxed text-white/70">
              Every question you got wrong waits for you here — wrong choice,
              a Final Boss miss. Solve it again on the
              board, watch its video explanation, and once you get it right
              it leaves this list by itself.
            </p>
          </div>
        </div>
      </section>

      {missedIds.length === 0 ? (
        <section className="mt-7 rounded-3xl bg-white px-5 py-10 text-center shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:px-8">
          <CircleCheck className="mx-auto h-12 w-12 text-emerald-500" />
          <h2 className="mt-3 text-2xl font-extrabold">No missed questions</h2>
          <p className="mx-auto mt-2 max-w-md text-base text-[var(--dim)]">
            <span dir="rtl" lang="ar">لسه مفيش غلطات — كمّل حل، وأي سؤال تغلط فيه هييجي هنا عشان تراجعه بشرحه.</span>
          </p>
          <button
            type="button"
            onClick={onHome}
            className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#131315] px-6 text-base font-extrabold text-white hover:opacity-90"
          >
            Back to the lessons <ArrowRight className="h-5 w-5" />
          </button>
        </section>
      ) : (
        <>
          {groups.map(({ lesson, entries }) => (
            <section key={lesson.id} className="mt-7">
              <h2 dir="auto" className="flex flex-wrap items-center gap-2 text-lg font-extrabold">
                {lesson.title}
                <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-extrabold text-red-600 tabular-nums">
                  {entries.length}
                </span>
              </h2>
              <div className="mt-3 grid gap-3">
                {entries.map(({ question, index }) => (
                  <button
                    key={question.id}
                    type="button"
                    onClick={() => onOpen(flatIds, flatIds.indexOf(question.id))}
                    className="flex w-full min-w-0 items-center gap-3 rounded-3xl bg-white p-4 text-left shadow-[0_8px_30px_rgba(19,19,21,0.05)] transition-shadow hover:shadow-[0_12px_36px_rgba(19,19,21,0.1)] sm:p-5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-sm font-extrabold text-red-600 tabular-nums">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold">
                        {question.instruction}
                      </span>
                      <span className="mt-0.5 block text-sm text-[var(--dim)]">
                        {question.source}
                        {question.page > 0 ? ` · PDF p. ${question.page}` : ""}
                        {question.points !== undefined ? ` · ${question.points} points` : ""}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#f7eaf5] px-3 py-1.5 text-xs font-extrabold">
                      <Play className="h-3.5 w-3.5 text-[#b04a9e]" /> Review
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          <div className="mt-8 text-center">
            {confirmClear ? (
              <span className="inline-flex flex-wrap items-center justify-center gap-2">
                <span className="text-sm font-semibold text-[var(--dim)]">
                  Clear all {missedIds.length} missed questions?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onClearAll();
                  }}
                  className="rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-400"
                >
                  Yes, clear all
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-semibold hover:bg-[#f2f2f4]"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold text-[var(--dim)] hover:bg-white hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" /> Clear all missed questions
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}


/* ---------------- أسئلة غشتها 😂 ----------------
   Currently-yellow questions: explanation peeked via the urgent
   button, still unsolved. Derived from progress.peeked (no new
   storage). Opening one is the normal solve view — board, choices
   enabled, steps hidden until a pick, video gated + urgent — via
   the shared review plumbing; the pick clears peeked, so the
   question leaves this list (wrong picks also join Missed). */

function CheatedView({
  peekedIds,
  onOpen,
  onHome,
}: {
  peekedIds: string[];
  onOpen: (ids: string[], index: number) => void;
  onHome: () => void;
}) {
  // Group by lesson, lessons in course order; flat ids in the same
  // order so review prev/next walks the list as shown.
  const groups = LESSONS.map((lesson) => ({
    lesson,
    entries: lesson.questions
      .map((question, index) => ({ question, index }))
      .filter(({ question }) => peekedIds.includes(question.id)),
  })).filter((g) => g.entries.length > 0);
  const flatIds = groups.flatMap((g) => g.entries.map((e) => e.question.id));

  return (
    <div>
      <button
        type="button"
        onClick={onHome}
        className="mb-3 inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#f2f2f4]"
      >
        <ArrowLeft className="h-4 w-4" /> All lessons
      </button>
      <section className="relative overflow-hidden rounded-3xl bg-[#131315] px-5 py-7 text-white shadow-[0_16px_44px_rgba(19,19,21,0.22)] sm:px-8">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
        />
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-400">
            <Eye className="h-8 w-8" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="flex flex-wrap items-center gap-2.5 text-3xl font-extrabold tracking-tight">
              <span dir="rtl" lang="ar">أسئلة غشتها 😂</span>
              {peekedIds.length > 0 && (
                <span className="rounded-full bg-amber-400 px-3 py-1 text-sm font-extrabold text-[#131315] tabular-nums">
                  {peekedIds.length}
                </span>
              )}
            </h1>
            <p dir="rtl" lang="ar" className="mt-2 max-w-2xl text-left text-base leading-relaxed text-white/70">
              دي الأسئلة اللي دوستلها مستعجل وشفت شرحها قبل ما تحلها، ولسه متعلمة أصفر «مستعجل». ارجع حل كل واحد بنفسك على البورد، وأول ما تختار هيتشال من هنا: صح يبقى أخضر، وغلط يبقى أحمر وهيروح كمان لقائمة غلطاتك.
            </p>
          </div>
        </div>
      </section>

      {peekedIds.length === 0 ? (
        <section className="mt-7 rounded-3xl bg-white px-5 py-10 text-center shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:px-8">
          <CircleCheck className="mx-auto h-12 w-12 text-emerald-500" />
          <h2 dir="rtl" lang="ar" className="mt-3 text-2xl font-extrabold">مفيش غش هنا 😂</h2>
          <p className="mx-auto mt-2 max-w-md text-base text-[var(--dim)]">
            <span dir="rtl" lang="ar">لسه ما غشتش ولا سؤال — كمّل حل بنفسك يا بطل، وأي سؤال تدوسله مستعجل وتشوف شرحه قبل ما تحله هييجي يستناك هنا.</span>
          </p>
          <button
            type="button"
            onClick={onHome}
            className="mt-5 inline-flex h-12 items-center gap-2 rounded-2xl bg-[#131315] px-6 text-base font-extrabold text-white hover:opacity-90"
          >
            Back to the lessons <ArrowRight className="h-5 w-5" />
          </button>
        </section>
      ) : (
        groups.map(({ lesson, entries }) => (
          <section key={lesson.id} className="mt-7">
            <h2 dir="auto" className="flex flex-wrap items-center gap-2 text-lg font-extrabold">
              {lesson.title}
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-extrabold text-amber-800 tabular-nums">
                {entries.length}
              </span>
            </h2>
            <div className="mt-3 grid gap-3">
              {entries.map(({ question, index }) => (
                <button
                  key={question.id}
                  type="button"
                  onClick={() => onOpen(flatIds, flatIds.indexOf(question.id))}
                  className="flex w-full min-w-0 items-center gap-3 rounded-3xl bg-white p-4 text-left shadow-[0_8px_30px_rgba(19,19,21,0.05)] transition-shadow hover:shadow-[0_12px_36px_rgba(19,19,21,0.1)] sm:p-5"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-sm font-extrabold text-amber-800 tabular-nums">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold">
                      {question.instruction}
                    </span>
                    <span className="mt-0.5 block text-sm text-[var(--dim)]">
                      {question.source}
                      {question.page > 0 ? ` · PDF p. ${question.page}` : ""}
                      {question.points !== undefined ? ` · ${question.points} points` : ""}
                      {" · "}
                      <span dir="rtl" lang="ar" className="font-bold text-amber-700">مستعجل</span>
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1.5 text-xs font-extrabold text-amber-900">
                    <PenLine className="h-3.5 w-3.5" />
                    <span dir="rtl" lang="ar">حلّه بنفسك</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

/* ---------------- Common Mistakes (غلطات الناس) ---------------- */

function CommonView({
  onOpen,
  onHome,
}: {
  onOpen: (ids: string[], index: number) => void;
  onHome: () => void;
}) {
  const [cache] = useState<CommonCache | null>(loadCommonCache);
  const [counts, setCounts] = useState<Record<string, number>>(cache?.counts ?? {});
  const [updatedAt, setUpdatedAt] = useState<number | null>(cache?.at ?? null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  // Refresh on open and on demand. Cached counts render instantly;
  // the fresh blob (2 parallel requests) replaces them behind the
  // list. A real failure keeps the cached list and says so.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);
    void fetchCommonCounts()
      .then((fresh) => {
        if (cancelled) return;
        setCounts(fresh);
        const at = Date.now();
        setUpdatedAt(at);
        try {
          window.localStorage.setItem(
            COMMON_CACHE_KEY,
            JSON.stringify({ at, counts: fresh }),
          );
        } catch {
          /* ignore */
        }
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const ranked = Object.entries(counts)
    .filter(([, n]) => n >= COMMON_MIN_COUNT)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, n]) => ({ id, n, entry: QUESTION_LOOKUP.get(id) }))
    .filter((r) => r.entry);
  const flatIds = ranked.map((r) => r.id);

  return (
    <div>
      <button
        type="button"
        onClick={onHome}
        className="mb-3 inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#f2f2f4]"
      >
        <ArrowLeft className="h-4 w-4" /> All lessons
      </button>
      <section className="relative overflow-hidden rounded-3xl bg-[#131315] px-5 py-7 text-white shadow-[0_16px_44px_rgba(19,19,21,0.22)] sm:px-8">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
        />
        <div className="flex flex-wrap items-start gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#e3b9df,#8aaddb)] text-[#131315]">
            <Users className="h-8 w-8" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="flex flex-wrap items-center gap-2.5 text-3xl font-extrabold tracking-tight">
              Common Mistakes
              <span dir="rtl" lang="ar" className="text-2xl font-extrabold text-[#e3b9df]">
                غلطات الناس
              </span>
            </h1>
            <p className="mt-2 max-w-2xl text-base leading-relaxed text-white/70">
              The questions students miss most, counted anonymously across
              everyone solving here — a question only appears once more than
              one person has got it wrong. The list refreshes every time you
              open it.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                disabled={loading}
                className="inline-flex h-11 items-center gap-2 rounded-2xl bg-white px-5 text-sm font-extrabold text-[#131315] hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                {loading ? "Updating…" : "Refresh"}
              </button>
              <span className="text-sm font-semibold text-white/55">
                {loading
                  ? "Checking what people miss…"
                  : updatedAt
                    ? `Last updated ${new Date(updatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                    : ""}
              </span>
            </div>
          </div>
        </div>
      </section>

      {loadFailed && ranked.length > 0 && !loading && (
        <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          Could not refresh the counts just now — showing the last saved
          list. Tap Refresh to try again.
        </p>
      )}

      {loadFailed && ranked.length === 0 && !loading ? (
        <section className="mt-7 rounded-3xl bg-white px-5 py-10 text-center shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:px-8">
          <CircleAlert className="mx-auto h-12 w-12 text-[#b04a9e]" />
          <h2 className="mt-3 text-2xl font-extrabold">Could not load the counts</h2>
          <p className="mx-auto mt-2 max-w-md text-base text-[var(--dim)]">
            Check your connection and tap Refresh — your own Missed Questions
            still work offline.
          </p>
        </section>
      ) : ranked.length === 0 ? (
        <section className="mt-7 rounded-3xl bg-white px-5 py-10 text-center shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:px-8">
          <Users className="mx-auto h-12 w-12 text-[#8aaddb]" />
          <h2 className="mt-3 text-2xl font-extrabold">
            {loading ? "Checking what people miss…" : "Nothing here yet"}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-base text-[var(--dim)]">
            <span dir="rtl" lang="ar">
              لسه مفيش سؤال اتغلط فيه من أكتر من واحد — أول ما ده يحصل هيظهر هنا على طول.
            </span>
          </p>
        </section>
      ) : (
        <div className="mt-7 grid gap-3">
          {ranked.map(({ id, n, entry }, rank) => (
            <button
              key={id}
              type="button"
              onClick={() => onOpen(flatIds, rank)}
              className="flex w-full min-w-0 items-center gap-3 rounded-3xl bg-white p-4 text-left shadow-[0_8px_30px_rgba(19,19,21,0.05)] transition-shadow hover:shadow-[0_12px_36px_rgba(19,19,21,0.1)] sm:p-5"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e9eff9] text-sm font-extrabold text-[#2f5aa8] tabular-nums">
                {rank + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold">
                  {entry?.question.instruction}
                </span>
                <span dir="auto" className="mt-0.5 block truncate text-sm text-[var(--dim)]">
                  {entry?.lesson.title} · Question {(entry?.index ?? 0) + 1} ·{" "}
                  {entry?.question.source}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-red-50 px-3 py-1.5 text-xs font-extrabold whitespace-nowrap text-red-600">
                <span dir="rtl" lang="ar">اتغلط فيه {n >= COMMON_ALPHABET.length - 1 ? `${n}+` : n} مرة</span>
              </span>
              <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-[#f7eaf5] px-3 py-1.5 text-xs font-extrabold sm:inline-flex">
                <Play className="h-3.5 w-3.5 text-[#b04a9e]" /> Solve it
              </span>
            </button>
          ))}
        </div>
      )}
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
      "في أول الصفحة هتلاقي امتحان فاينال السنة اللي فاتت ظاهر لوحده فوق، بأسئلته ودرجاته وشرح فيديو لكل جزء.",
      "ودروس المنهج كلها متجمعة في فولدر اسمه Course lessons: دوس عليه يفتح ويوريك الدروس كلها، ودوس تاني يقفل. نفس الفولدر موجود في القائمة الجانبية.",
      "كل سؤال مكتوب مصدره ورقم صفحته في الـ PDF، وأسئلة امتحان السنة اللي فاتت مكتوب عليها درجاتها.",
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
      "مش محتاج البورد؟ دوس Collapse board وهيتقفل ويوفر مساحة، واختيارك بيتحفظ على كل الأسئلة حتى لو قفلت الموقع وفتحته تاني. دوس Expand board يرجع زي ما كان بكتابتك.",
    ],
  },
  {
    icon: Eye,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "الخطوات بتظهر بعد ما تختار",
    body: "حل الأول على البورد، وبعدين اختار من اختيارات الخطوة الأخيرة تحت.",
    points: [
      "أول ما تختار، خطوات الحل بالكامل والشكل النهائي هيظهروا على طول تحت البورد.",
      "اختيارك هو اللي بيحدد: صح يبقى أخضر، غلط يبقى أحمر ويروح لقائمة غلطاتك تراجعه بعدين.",
      "الاختيار بيتقفل بعد ما تختار، فحل بجد الأول قبل ما تدوس.",
    ],
  },
  {
    icon: Play,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "شرح فيديو لكل سؤال",
    body: `كل سؤال من الـ ${TOTAL_QUESTIONS} سؤال عنده شرح فيديو على وايت بورد، بالعامية المصرية والمصطلحات والأرقام بالإنجليش زي ما بتدرسوها.`,
    points: [
      "الفيديو مقفول لحد ما تحل: هتلاقي زرار رمادي مكتوب «الفيديو: حل الأول عشان يفتح»، وأول ما تختار إجابتك بيفتح ويبقى Watch explanation.",
      "مستعجل؟ دوس «مستعجل مفيش وقت عايز الفيديو دلوقتي» والشرح هيشتغل على طول، والسؤال هيبقى أصفر «مستعجل» — لا صح ولا غلط. الاختيارات هتفضل مفتوحة وتقدر تختار في نفس الزيارة عادي، وهتلاقي عند الاختيارات نصيحة إن الأفضل تسيبه وترجعله بعدين عشان تحله بنفسك.",
      "وأي سؤال مستعجل لسه ما اتحلش هتلاقيه مستنيك في قسم «أسئلة غشتها 😂» في الصفحة الرئيسية والقائمة الجانبية، متقسم حسب الدرس وعدده باين على طول. افتحه وحله بنفسك، وأول ما تختار هيتشال من القسم: صح يبقى أخضر، وغلط يبقى أحمر وهيروح لغلطاتك كمان.",
      "خطوات الحل بتتكتب على البورد خطوة خطوة مع صوت الشرح، والكلام مكتوب تحت البورد وانت بتتفرج.",
      "تقدر توقف وتكمل، تقدم وترجع، تسرّع الصوت، أو تكبّر الشاشة على الآخر.",
      "ونفس الزرار موجود على كل سؤال في امتحان Final Boss الراندوم، وانت بتحل وفي المراجعة بعد ما تسلم.",
    ],
  },
  {
    icon: ListChecks,
    iconClass: "bg-[#e9eff9] text-[#2f5aa8]",
    title: "اختيارات الخطوة الأخيرة",
    body: "تحت البورد في 4 اختيارات، دي أشكال الخطوة الأخيرة في الحل مش الإجابة النهائية.",
    points: [
      "اختار اللي خطواتك المفروض تخلص بيها، وهتعرف النتيجة على طول وخطوات الحل كلها هتظهر.",
      "واقف في حتة؟ دوس Hint فوق البورد هيديك تلميح يزقك لقدام من غير ما يفتح الحل.",
    ],
  },
  {
    icon: CircleCheck,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "الـ Done والتقدم والتنقل",
    body: "الاختيار الصح بيعلم السؤال Done أخضر، والغلط أحمر، والمستعجل أصفر لحد ما يتحل بجد.",
    points: [
      "شريط تقدمك وعدد اللي خلصته في كل درس بيتحدثوا وانت بتحل.",
      "اتنقل بـ Previous و Next، أو دوس All questions عشان تقفز لأي سؤال في الدرس.",
      "Reset progress و How to use (الشرح ده) موجودين تحت في قائمة الدروس، والـ Reset بيمسح تقدمك وخط إيدك المحفوظ وبيرجع الموقع من الأول خالص زي أول مرة.",
    ],
  },
  {
    icon: Zap,
    iconClass: "bg-[#f7eaf5] text-[#b04a9e]",
    title: "امتحان Final Boss السريع",
    body: "في أول الصفحة الرئيسية هتلاقي قسم كبير اسمه Final Boss — 20-Question Blitz: امتحان سريع 20 سؤال على المنهج كله.",
    points: [
      "بييجي سؤال عشوائي من كل درس من الـ 18 درس (منهم امتحان السنة اللي فاتت)، وسؤالين زيادة عشوائيين، وكل امتحان جديد بيتخلط من الأول فمفيش امتحانين زي بعض.",
      "في الامتحان مفيش Hint ولا خطوات حل، بس كل سؤال معاه زرار Watch explanation لو وقفت في حتة: بتحل على البورد وتختار الخطوة الأخيرة الصح، وفي مؤقّت بيعد وقتك.",
      "لما تخلص دوس Finish exam هتطلعلك نتيجتك من 20 ومراجعة كل سؤال: اختيارك، والاختيار الصح، وخطوات الحل، وشرح الفيديو بتاعه.",
      "أحسن نتيجة ليك بتتحفظ وبتظهر على كارت الامتحان، والامتحان مش بيأثر على تقدمك في الدروس ولا خط إيدك المحفوظ.",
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
            ["★", "امتحان فاينال السنة اللي فاتت", "11 questions · 70 points", "20%", true],
            ["▸", "Course lessons — folder", "17 lessons · tap to open", "35%", false],
            ["01", "Differentiation", "28 questions", "100%", false],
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
              <Check className="h-3.5 w-3.5" /> Correct
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3 py-2 text-xs font-bold text-red-800">
              <CircleX className="h-3.5 w-3.5" /> Wrong
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
              مستعجل
            </span>
          </div>
        </div>
      </div>
    );
  }
  if (step === 3) {
    // Watch explanation button + whiteboard mock
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="flex items-center gap-3 rounded-2xl bg-[#131315] px-4 py-3 text-white">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e3b9df] text-[#131315]">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-extrabold">Watch explanation</span>
            <span className="block truncate text-[11px] text-white/60">
              شرح فيديو بالعامية المصرية
            </span>
          </span>
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-extrabold tabular-nums">
            0:58
          </span>
        </div>
        <div className="board-grid mt-2.5 rounded-2xl border border-[var(--border)] px-4 py-3">
          <p className="text-sm font-bold text-[#131315]">y = x² + 5x</p>
          <p className="mt-1 text-sm font-bold text-[#2f5aa8]">y′ = 2x + 5</p>
          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#e8e8ea]">
            <div className="h-full w-[45%] rounded-full bg-[#e3b9df]" />
          </div>
        </div>
      </div>
    );
  }
  if (step === 4) {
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
  if (step === 6) {
    // Final Boss exam mock
    return (
      <div className={frame} aria-hidden="true" dir="ltr">
        <div className="rounded-2xl bg-[#131315] p-4 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#e3b9df,#8aaddb)] text-[#131315]">
              <Zap className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-extrabold">
                Final Boss — 20-Question Blitz
              </span>
              <span className="block text-[11px] text-white/55">
                20 questions · all 18 lessons · random every time
              </span>
            </span>
            <span className="rounded-full bg-[#e3b9df] px-2.5 py-1 text-[11px] font-extrabold whitespace-nowrap text-[#131315]">
              Best: 16/20
            </span>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15">
            <div className="h-full w-[35%] rounded-full bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]" />
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] font-bold text-white/60">
            <span>Question 7 / 20</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Timer className="h-3.5 w-3.5" /> 4:32
            </span>
          </div>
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
              onClick={() => {
                if (isLast) {
                  countClick("start-solving");
                  onClose();
                } else {
                  setStep((n) => Math.min(total - 1, n + 1));
                }
              }}
              className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#131315] px-6 text-base font-bold text-white sm:h-14"
            >
              {isLast ? "يلا نبدأ" : "اللي بعده"}
              <ArrowLeft className="h-5 w-5" />
            </button>
          </div>

          {/* Skip stays big and unmissable on every step. */}
          <button
            type="button"
            onClick={() => {
              countClick("tutorial-skip");
              onClose();
            }}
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
  navTotal,
  reviewLabel,
  onBack,
  picked,
  isDone,
  isPeeked,
  doneMap,
  pickedMap,
  peekedMap,
  onPick,
  onUrgent,
  boardEpoch,
  boardCollapsed,
  onToggleBoard,
  onPrev,
  onNext,
  onJump,
}: {
  lesson: Lesson;
  question: Question;
  index: number;
  navTotal?: number;
  reviewLabel?: string;
  onBack?: () => void;
  picked: number | undefined;
  isDone: boolean;
  isPeeked: boolean;
  doneMap: Record<string, boolean>;
  pickedMap: Record<string, number>;
  peekedMap: Record<string, boolean>;
  onPick: (choice: number) => void;
  onUrgent: () => void;
  boardEpoch: number;
  boardCollapsed: boolean;
  onToggleBoard: () => void;
  onPrev: () => void;
  onNext: () => void;
  onJump: (index: number) => void;
}) {
  const [hintOpen, setHintOpen] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  // Review (Missed/Common/أسئلة غشتها 😂) is a fresh attempt every entry: choices
  // enabled and steps hidden until a new pick, whatever the stored
  // pick was. In lessons the stored pick is the locked attempt.
  const [attemptPick, setAttemptPick] = useState<number | undefined>(undefined);
  // Urgent no longer locks anything: after peeking at the video the
  // choices stay enabled in the same visit; the question just stays
  // yellow «مستعجل» until a real pick decides it.

  const total = navTotal ?? lesson.questions.length;
  const inReview = navTotal !== undefined;
  const effectivePick = attemptPick ?? (inReview ? undefined : picked);
  const pickedCorrect =
    effectivePick !== undefined && effectivePick === question.correct_index;
  const pickedWrong =
    effectivePick !== undefined && effectivePick !== question.correct_index;
  const solved = effectivePick !== undefined || (!inReview && isDone);
  const choicesLocked = effectivePick !== undefined;

  const pick = (choice: number) => {
    if (choicesLocked) return;
    setAttemptPick(choice);
    onPick(choice);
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
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="mb-3 inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#f2f2f4]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to {reviewLabel ?? "the list"}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p
          dir="auto"
          className="text-xs font-bold tracking-[0.16em] text-[#2f5aa8] uppercase"
        >
          {lesson.title}
        </p>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#f7eaf5] px-3 py-1 text-xs font-bold">
            {question.source}
          </span>
          {question.points !== undefined && (
            <span className="rounded-full bg-[#131315] px-3 py-1 text-xs font-extrabold text-white">
              {question.points} points
            </span>
          )}
          {question.page > 0 && (
            <span className="rounded-full bg-[#e9eff9] px-3 py-1 text-xs font-bold">
              PDF p. {question.page}
            </span>
          )}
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
        <QuestionExplanation
          questionId={question.id}
          locked={!solved}
          onUrgent={onUrgent}
        />
        {isPeeked && !solved && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span dir="rtl" lang="ar" className="text-left">
              <span className="font-extrabold">مستعجل</span>
              {" — السؤال ده متعلم أصفر «مستعجل» عشان شفت الشرح قبل ما تحله. تقدر تحله وتختار دلوقتي عادي والاختيارات مفتوحة. هتلاقيه مستنيك في قسم «أسئلة غشتها 😂» لحد ما تحله بجد ويبقى أخضر أو أحمر."}
            </span>
          </p>
        )}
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
          <span
            className={`inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-bold ${
              pickedCorrect || (!inReview && isDone)
                ? "border-emerald-600 bg-emerald-600 text-white"
                : pickedWrong
                  ? "border-red-500 bg-red-500 text-white"
                  : isPeeked
                    ? "border-amber-400 bg-amber-100 text-amber-900"
                    : "border-[var(--border)] bg-[#f8f8f8] text-[var(--dim)]"
            }`}
          >
            {pickedCorrect || (!inReview && isDone) ? (
              <>
                <Check className="h-4 w-4" /> Correct · Done
              </>
            ) : pickedWrong ? (
              <>
                <CircleX className="h-4 w-4" /> Wrong
              </>
            ) : isPeeked ? (
              <span dir="rtl" lang="ar">مستعجل</span>
            ) : (
              "Not solved yet"
            )}
          </span>
          {!inReview && (
          <button
            type="button"
            onClick={() => setIndexOpen((v) => !v)}
            aria-expanded={indexOpen}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 text-sm font-semibold hover:bg-[#e9eff9]"
          >
            <LayoutGrid className="h-4 w-4 text-[#2f5aa8]" />
            All questions
          </button>
          )}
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
                    : peekedMap[q.id]
                      ? "bg-amber-100 text-amber-900 border-amber-400"
                      : "bg-white text-[#131315] border-[var(--border)]";
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onJump(i)}
                    aria-label={`Go to question ${i + 1}, ${q.source}${
                      doneMap[q.id]
                        ? ", correct"
                        : pickedMap[q.id] !== undefined &&
                            pickedMap[q.id] !== q.correct_index
                          ? ", wrong"
                          : peekedMap[q.id]
                            ? ", مستعجل"
                            : ""
                    }`}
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
        <CollapsibleBoard collapsed={boardCollapsed} onToggle={onToggleBoard}>
          <Board questionId={question.id} epoch={boardEpoch} />
        </CollapsibleBoard>

        {effectivePick !== undefined ? (
          <SolutionStepsPanel question={question} />
        ) : (
          <p className="mt-5 flex items-start gap-2 rounded-2xl bg-[#f8f8f8] px-4 py-3 text-sm font-semibold text-[var(--dim)]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            The full solution steps appear here right after you pick your
            last-step choice below.
          </p>
        )}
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
        {isPeeked && !solved && (
          <p
            dir="rtl"
            lang="ar"
            className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-left text-sm font-semibold text-amber-900"
          >
            نصيحة: الأفضل تسيبه وترجعله بعدين عشان تحله بنفسك
          </p>
        )}
        <div className="mt-4 grid gap-3">
          {question.last_step_choices.map((choice, i) => {
            const isPicked = effectivePick === i;
            const isCorrect = i === question.correct_index;
            const showCorrect = effectivePick !== undefined && isCorrect;
            const showWrong = isPicked && !isCorrect;
            return (
              <button
                key={i}
                type="button"
                disabled={choicesLocked}
                onClick={() => pick(i)}
                aria-pressed={isPicked}
                aria-label={`Choice ${LETTERS[i]}`}
                className={`flex items-start gap-3 rounded-2xl border-2 px-4 py-4 text-left transition-colors disabled:cursor-not-allowed ${
                  showCorrect
                    ? "border-emerald-600 bg-emerald-50"
                    : showWrong
                      ? "border-red-400 bg-red-50"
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
        {pickedWrong && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-900"
          >
            <CircleX className="mt-0.5 h-4 w-4 shrink-0" />
            Not that one — the full solution is under the board above, and
            this question joined your Missed Questions to retry later.
          </p>
        )}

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
      {index === total - 1 && !inReview && (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-[#2f5aa8]">
          <Flag className="h-4 w-4" /> End of {lesson.title} — pick the next lesson from the
          menu.
        </p>
      )}
      {index === total - 1 && inReview && onBack && (
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-[#2f5aa8]">
          <Flag className="h-4 w-4" /> Last one in {reviewLabel ?? "this list"} — go back to
          the list when you are done.
        </p>
      )}
    </div>
  );
}

/* ---------------- Final Boss exam view ---------------- */

function ExamView({
  exam,
  examScores,
  boardEpoch,
  boardCollapsed,
  onToggleBoard,
  onAnswer,
  onIndex,
  onFinish,
  onNewExam,
  onHome,
}: {
  exam: ExamState;
  examScores: ExamScores | null;
  boardEpoch: number;
  boardCollapsed: boolean;
  onToggleBoard: () => void;
  onAnswer: (index: number, choice: number) => void;
  onIndex: (index: number) => void;
  onFinish: () => void;
  onNewExam: () => void;
  onHome: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);

  // Timer counts up while the exam is active; no hard limit.
  useEffect(() => {
    if (exam.phase !== "active") return;
    const tick = () => setElapsed((Date.now() - exam.startedAt) / 1000);
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [exam.phase, exam.startedAt]);

  const answeredCount = exam.answers.filter((a) => a !== undefined).length;
  // Recompute from the start time on every render too, so the timer is
  // exact after answering/navigating even if interval ticks were
  // throttled while the tab was in the background.
  const displayElapsed =
    exam.phase === "active"
      ? Math.max(elapsed, (Date.now() - exam.startedAt) / 1000)
      : elapsed;

  if (exam.phase === "finished") {
    const score = exam.items.reduce(
      (n, item, i) => n + (exam.answers[i] === item.question.correct_index ? 1 : 0),
      0,
    );
    const pct = Math.round((score / EXAM_SIZE) * 100);
    const message =
      score >= 18
        ? "Final Boss defeated. The whole curriculum is yours — walk into the exam like you own it."
        : score >= 15
          ? "Very strong. A couple of slips between you and a perfect run — check them below."
          : score >= 11
            ? "Solid run. Review the misses below, then take another random exam."
            : score >= 6
              ? "Good start — the review below shows exactly which lessons need another pass."
              : "Every boss takes a few attempts. Review each question below, revise those lessons, and run it again.";
    return (
      <div>
        <section className="relative overflow-hidden rounded-3xl bg-[#131315] px-5 py-8 text-center text-white shadow-[0_16px_44px_rgba(19,19,21,0.22)] sm:px-8">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1.5 bg-[linear-gradient(90deg,#e3b9df,#8aaddb)]"
          />
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#e3b9df,#8aaddb)] text-[#131315]">
            <Trophy className="h-9 w-9" />
          </span>
          <p className="mt-4 text-xs font-extrabold tracking-[0.18em] text-[#e3b9df] uppercase">
            {EXAM_NAME} — result
          </p>
          <p className="mt-2 text-6xl font-extrabold tracking-tight tabular-nums sm:text-7xl">
            {score}
            <span className="text-3xl text-white/40 sm:text-4xl"> / {EXAM_SIZE}</span>
          </p>
          <p className="mt-1 text-lg font-bold text-[#8aaddb]">{pct}%</p>
          <p className="mx-auto mt-3 max-w-xl text-base leading-relaxed text-white/70">
            {message}
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold tabular-nums">
              <Timer className="h-4 w-4 text-[#8aaddb]" />{" "}
              {formatElapsed(exam.finishedElapsed ?? displayElapsed)}
            </span>
            {examScores && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e3b9df] px-3.5 py-1.5 text-sm font-extrabold text-[#131315]">
                <Trophy className="h-4 w-4" /> Best: {examScores.best}/{EXAM_SIZE}
              </span>
            )}
            <span className="rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-bold">
              {answeredCount} of {EXAM_SIZE} answered
            </span>
          </div>
          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={onNewExam}
              className="inline-flex h-14 items-center justify-center gap-2.5 rounded-2xl bg-[linear-gradient(120deg,#e3b9df,#8aaddb)] px-7 text-base font-extrabold text-[#131315] transition-opacity hover:opacity-90"
            >
              <RotateCcw className="h-5 w-5" /> New random exam
            </button>
            <button
              type="button"
              onClick={onHome}
              className="inline-flex h-14 items-center justify-center gap-2 rounded-2xl border border-white/25 px-7 text-base font-bold text-white hover:bg-white/10"
            >
              Back home
            </button>
          </div>
        </section>

        <h2 className="mt-9 flex items-center gap-2 text-lg font-bold">
          <ListChecks className="h-5 w-5 text-[#2f5aa8]" /> Review your answers
        </h2>
        <div className="mt-4 space-y-4">
          {exam.items.map((item, i) => {
            const picked = exam.answers[i];
            const correct = picked === item.question.correct_index;
            const correctChoice =
              item.question.last_step_choices[item.question.correct_index] ?? "";
            const pickedChoice =
              picked !== undefined
                ? (item.question.last_step_choices[picked] ?? "")
                : null;
            return (
              <section
                key={`${item.question.id}-${i}`}
                className="rounded-3xl bg-white p-5 shadow-[0_8px_30px_rgba(19,19,21,0.05)] sm:p-6"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#131315] px-3 py-1 text-xs font-extrabold text-white tabular-nums">
                    Q{i + 1}
                  </span>
                  <span className="text-sm font-bold">{item.lesson.title}</span>
                  <span className="rounded-full bg-[#f2f2f4] px-2.5 py-1 text-xs font-semibold text-[var(--dim)]">
                    {item.question.source}
                    {item.question.page > 0 ? ` · PDF p. ${item.question.page}` : ""}
                    {item.question.points !== undefined
                      ? ` · ${item.question.points} points`
                      : ""}
                  </span>
                  <span
                    className={`ml-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold ${
                      correct
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-red-50 text-red-800"
                    }`}
                  >
                    {correct ? (
                      <CircleCheck className="h-4 w-4" />
                    ) : (
                      <CircleX className="h-4 w-4" />
                    )}
                    {correct ? "Correct" : picked === undefined ? "No answer" : "Wrong"}
                  </span>
                </div>
                <p className="mt-3 text-sm font-semibold">{item.question.instruction}</p>
                <div className="mt-1.5">
                  <Tex latex={item.question.prompt_latex} display />
                </div>
                <QuestionExplanation questionId={item.question.id} />
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  <div
                    className={`rounded-2xl border-2 px-4 py-3 ${
                      correct
                        ? "border-emerald-600 bg-emerald-50"
                        : "border-red-300 bg-red-50"
                    }`}
                  >
                    <p className="text-xs font-extrabold tracking-wider uppercase opacity-60">
                      Your pick{picked !== undefined ? ` — ${LETTERS[picked]}` : ""}
                    </p>
                    {pickedChoice !== null ? (
                      <span className="tex-choice mt-1 block overflow-hidden">
                        <Tex latex={pickedChoice} fit />
                      </span>
                    ) : (
                      <p className="mt-1 text-sm font-semibold">You left this one blank.</p>
                    )}
                  </div>
                  <div className="rounded-2xl border-2 border-emerald-600 bg-emerald-50 px-4 py-3">
                    <p className="text-xs font-extrabold tracking-wider uppercase opacity-60">
                      Correct last step — {LETTERS[item.question.correct_index]}
                    </p>
                    <span className="tex-choice mt-1 block overflow-hidden">
                      <Tex latex={correctChoice} fit />
                    </span>
                  </div>
                </div>
                <details className="group mt-4">
                  <summary className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] bg-white px-4 py-2 text-sm font-bold hover:bg-[#e9eff9]">
                    <Eye className="h-4 w-4 text-[#2f5aa8]" /> Solution steps
                  </summary>
                  <ol className="mt-3 space-y-2.5 rounded-2xl bg-[#e9eff9] px-5 py-4">
                    {item.question.checkpoints.map((step, j) => (
                      <li key={j} className="flex items-start gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-sm font-extrabold text-[#2f5aa8]">
                          {j + 1}
                        </span>
                        <span className="min-w-0 flex-1 pt-0.5 text-[15px] leading-relaxed font-medium">
                          <CheckpointText text={step} />
                        </span>
                      </li>
                    ))}
                  </ol>
                  <div className="mt-3 rounded-2xl bg-[#131315] px-5 py-4 text-white">
                    <p className="text-xs font-bold tracking-wider text-white/55 uppercase">
                      Expected final form
                    </p>
                    <div className="mt-1.5 overflow-x-auto [&_.katex]:text-white">
                      <Tex latex={item.question.expected_final_latex} display />
                    </div>
                  </div>
                </details>
              </section>
            );
          })}
        </div>

        <div className="mt-8 flex flex-col gap-3 pb-safe sm:flex-row">
          <button
            type="button"
            onClick={onNewExam}
            className="inline-flex h-14 flex-1 items-center justify-center gap-2.5 rounded-2xl bg-[#131315] px-7 text-base font-extrabold text-white"
          >
            <RotateCcw className="h-5 w-5" /> New random exam
          </button>
          <button
            type="button"
            onClick={onHome}
            className="inline-flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-7 text-base font-bold"
          >
            Back home
          </button>
        </div>
      </div>
    );
  }

  const item = exam.items[exam.index] as ExamItem;
  const { lesson, question } = item;
  const picked = exam.answers[exam.index];
  const unanswered = EXAM_SIZE - answeredCount;

  return (
    <div>
      {/* Exam header */}
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-2 text-xs font-extrabold tracking-[0.16em] text-[#b04a9e] uppercase">
          <Zap className="h-4 w-4" /> {EXAM_NAME}
        </p>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#131315] px-3 py-1 text-xs font-extrabold text-white tabular-nums">
            <Timer className="h-3.5 w-3.5 text-[#8aaddb]" /> {formatElapsed(displayElapsed)}
          </span>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-bold shadow-sm tabular-nums">
            {answeredCount} / {EXAM_SIZE} answered
          </span>
        </span>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-[#e8e8ea]"
        role="progressbar"
        aria-valuenow={answeredCount}
        aria-valuemin={0}
        aria-valuemax={EXAM_SIZE}
        aria-label="Exam questions answered"
      >
        <div
          className="h-full rounded-full bg-[linear-gradient(90deg,#e3b9df,#8aaddb)] transition-all"
          style={{ width: `${(answeredCount / EXAM_SIZE) * 100}%` }}
        />
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <p className="text-base font-extrabold tabular-nums">
          Question {exam.index + 1} <span className="text-[var(--dim)]">/ {EXAM_SIZE}</span>
        </p>
        <span className="rounded-full bg-[#f7eaf5] px-3 py-1 text-xs font-bold">
          {lesson.title}
        </span>
        <span className="rounded-full bg-[#e9eff9] px-3 py-1 text-xs font-bold">
          {question.source}
          {question.page > 0 ? ` · PDF p. ${question.page}` : ""}
          {question.points !== undefined ? ` · ${question.points} points` : ""}
        </span>
      </div>

      {/* Question */}
      <section className="mt-4 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <p className="text-base font-semibold">{question.instruction}</p>
        <div className="mt-3 text-[#131315]">
          <Tex latex={question.prompt_latex} display className="text-lg sm:text-xl" />
        </div>
        {/* The question travels with its video explanation, same as in
            the lessons — stuck mid-exam, watch it right here. */}
        <QuestionExplanation questionId={question.id} />
      </section>

      {/* Working surface — exam-scoped board, so lesson handwriting is
          never touched. */}
      <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <CollapsibleBoard collapsed={boardCollapsed} onToggle={onToggleBoard}>
          <Board
            key={`${exam.sessionId}-${question.id}`}
            questionId={`exam-${exam.sessionId}-${question.id}`}
            epoch={boardEpoch}
          />
        </CollapsibleBoard>
      </section>

      {/* Last-step choices — no feedback until you submit. */}
      <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)] sm:p-7">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <ListChecks className="h-5 w-5 text-[#2f5aa8]" />
          Which last step is correct?
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Pick the form your working should end with. You can change your pick
          any time before you submit — results come at the end. Stuck? The
          Watch explanation video for this question is above the board.
        </p>
        <div className="mt-4 grid gap-3">
          {question.last_step_choices.map((choice, i) => {
            const isPicked = picked === i;
            return (
              <button
                key={i}
                type="button"
                onClick={() => onAnswer(exam.index, i)}
                aria-pressed={isPicked}
                aria-label={`Choice ${LETTERS[i]}`}
                className={`flex items-start gap-3 rounded-2xl border-2 px-4 py-4 text-left transition-colors ${
                  isPicked
                    ? "border-[#131315] bg-[#f7eaf5]"
                    : "border-[var(--border)] bg-white hover:border-[#8aaddb] hover:bg-[#fbfcfe]"
                }`}
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold ${
                    isPicked ? "bg-[#131315] text-white" : "bg-[#f2f2f4]"
                  }`}
                >
                  {LETTERS[i]}
                </span>
                <span className="tex-choice min-w-0 flex-1 overflow-hidden pt-1">
                  <Tex latex={choice} fit />
                </span>
                {isPicked && <Check className="mt-1 h-5 w-5 shrink-0" />}
              </button>
            );
          })}
        </div>
      </section>

      {/* Question grid */}
      {gridOpen && (
        <section className="mt-5 rounded-3xl bg-white p-5 shadow-[0_10px_36px_rgba(19,19,21,0.06)]">
          <p className="mb-3 text-xs font-semibold tracking-wider text-[var(--dim)] uppercase">
            Jump to a question — filled = answered
          </p>
          <div className="flex flex-wrap gap-1.5">
            {exam.items.map((it, i) => {
              const answered = exam.answers[i] !== undefined;
              return (
                <button
                  key={`${it.question.id}-${i}`}
                  type="button"
                  onClick={() => onIndex(i)}
                  aria-label={`Go to exam question ${i + 1}, ${it.lesson.title}${answered ? ", answered" : ", unanswered"}`}
                  aria-current={i === exam.index ? "true" : undefined}
                  className={`h-11 w-11 rounded-xl border text-sm font-bold tabular-nums ${
                    answered
                      ? "border-[#131315] bg-[#131315] text-white"
                      : "border-[var(--border)] bg-white text-[#131315]"
                  } ${i === exam.index ? "ring-2 ring-[#b04a9e] ring-offset-1" : ""}`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Prev / next / finish */}
      <nav aria-label="Exam navigation" className="mt-6 flex items-center gap-3">
        <button
          type="button"
          onClick={() => onIndex(exam.index - 1)}
          disabled={exam.index === 0}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-4 text-sm font-bold disabled:opacity-35 sm:flex-none sm:px-6"
        >
          <ChevronLeft className="h-5 w-5" /> Previous
        </button>
        <button
          type="button"
          onClick={() => setGridOpen((v) => !v)}
          aria-expanded={gridOpen}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-white px-4 text-sm font-bold hover:bg-[#e9eff9] sm:px-5"
        >
          <LayoutGrid className="h-4 w-4 text-[#2f5aa8]" />
          <span className="hidden sm:inline">All questions</span>
          <span className="tabular-nums sm:hidden">
            {exam.index + 1}/{EXAM_SIZE}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onIndex(exam.index + 1)}
          disabled={exam.index === EXAM_SIZE - 1}
          className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-[#131315] px-4 text-sm font-bold text-white disabled:opacity-35 sm:ml-auto sm:flex-none sm:px-6"
        >
          {exam.index === EXAM_SIZE - 1 ? "Last question" : "Next question"}
          <ChevronRight className="h-5 w-5" />
        </button>
      </nav>

      <div className="mt-4 pb-safe">
        {confirmFinish ? (
          <div
            role="alertdialog"
            aria-label="Submit exam with unanswered questions"
            className="rounded-3xl border-2 border-[#e3b9df] bg-[#f7eaf5] p-5"
          >
            <p className="flex items-start gap-2 text-base font-extrabold">
              <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#b04a9e]" />
              You still have {unanswered} unanswered{" "}
              {unanswered === 1 ? "question" : "questions"}.
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-[#131315]/70">
              Submit now and they count as wrong, or keep going and answer
              them first.
            </p>
            <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => setConfirmFinish(false)}
                className="inline-flex h-12 flex-1 items-center justify-center rounded-2xl bg-[#131315] px-6 text-sm font-extrabold text-white"
              >
                Keep going
              </button>
              <button
                type="button"
                onClick={() => onFinish()}
                className="inline-flex h-12 flex-1 items-center justify-center rounded-2xl border-2 border-[#131315] bg-white px-6 text-sm font-extrabold"
              >
                Submit anyway
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => (unanswered > 0 ? setConfirmFinish(true) : onFinish())}
            className="flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-[linear-gradient(120deg,#e3b9df,#8aaddb)] px-6 text-lg font-extrabold text-[#131315] transition-opacity hover:opacity-90"
          >
            <Flag className="h-6 w-6" />
            Finish exam
            <span className="text-sm font-bold text-[#131315]/60 tabular-nums">
              {answeredCount}/{EXAM_SIZE} answered
            </span>
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Solution steps (revealed in full after picking) ---------------- */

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
          // No surrounding space = part of the math itself (e.g. the
          // "gf" in \frac{gf'-fg'}{g^2} or "xy" in \left[2xy...\right]);
          // wrapping those in \text{} splits the expression inside its
          // braces and KaTeX then fails, rendering the raw LaTeX in red.
          if (!pre && !post) return match;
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

function SolutionStepsPanel({ question }: { question: Question }) {
  return (
    <div
      className="mt-5 rounded-2xl border border-[#c9d9f2] bg-[#e9eff9] px-5 py-4 text-[#131315]"
      role="status"
    >
      <p className="flex items-center gap-2 text-base font-extrabold">
        <ListChecks className="h-5 w-5 shrink-0 text-[#2f5aa8]" />
        Solution steps — full solution
      </p>
      <ol className="mt-4 space-y-3">
        {question.checkpoints.map((step, i) => (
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
      <div className="mt-4 rounded-2xl bg-[#131315] px-5 py-4 text-white">
        <p className="text-xs font-bold tracking-wider text-white/55 uppercase">
          Expected final form
        </p>
        <div className="mt-1.5 overflow-x-auto [&_.katex]:text-white">
          <Tex latex={question.expected_final_latex} display />
        </div>
      </div>
    </div>
  );
}

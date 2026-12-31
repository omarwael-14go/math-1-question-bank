import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Lock, Maximize, Pause, Play, RotateCcw, X, Zap } from "lucide-react";
import { Tex } from "./Tex";
import type { Explanation } from "../data/explanations";

/**
 * Whiteboard explanation player (pilot): a big "Watch explanation"
 * button expands an inline board where each solution line is written
 * in exactly when its narration segment starts. Narration style:
 * Egyptian colloquial explanation with math terms and numbers spoken
 * in English ("هنعمل derivative للـ function دي"). One audio segment
 * per step keeps writing and voice in sync by construction — lines
 * never appear on an evenly-spread timer.
 *
 * Segment chaining: a single <audio> element plays the playlist,
 * advancing on `ended`. A new segment's src is only played after its
 * `canplay` event — calling play() while the previous segment's
 * metadata was still loaded (readyState race) got the promise
 * rejected and playback stalled at every step boundary. The next
 * segment is preloaded in a throwaway Audio() so the handoff is
 * instant, and a load token makes stale async callbacks no-ops when
 * the user seeks/pauses/closes mid-load.
 */
export function ExplanationPlayer({
  explanation,
  questionId,
  totalHint,
  locked,
  onUrgent,
}: {
  /** Embedded explanation (pilot 3). Omit for lazy-loaded ones. */
  explanation?: Explanation;
  /** Lazy mode: fetch explanations/<questionId>.json on first open. */
  questionId?: string;
  totalHint?: number;
  /** Locked until solved: greyed «الفيديو: حل الأول عشان يفتح»
   * button plus an urgent button that opens now and marks the
   * question yellow (choices stay enabled either way). */
  locked?: boolean;
  onUrgent?: () => void;
}) {
  const [loaded, setLoaded] = useState<Explanation | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const steps = (loaded ?? explanation)?.steps ?? [];
  const offsets = useMemo(() => {
    const out: number[] = [];
    let acc = 0;
    for (const s of steps) {
      out.push(acc);
      acc += s.duration;
    }
    return out;
  }, [steps]);
  const total =
    steps.length > 0
      ? (offsets[offsets.length - 1] ?? 0) + (steps[steps.length - 1]?.duration ?? 0)
      : (totalHint ?? 0);

  const [open, setOpen] = useState(false);
  const pendingPlayRef = useRef(false);
  const [segment, setSegment] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [segTime, setSegTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ segment, playing, speed });
  stateRef.current = { segment, playing, speed };
  // Which segment index the <audio> element currently holds (-1 = none),
  // and a token bumped on every load/pause/close so callbacks from a
  // superseded load never start playback the user no longer wants.
  const loadedIndexRef = useRef(-1);
  const loadTokenRef = useRef(0);
  const preloadRef = useRef<HTMLAudioElement | null>(null);
  const loadSegmentRef = useRef<(i: number, a: boolean, at?: number) => void>(() => {});

  const globalTime = finished ? total : (offsets[segment] ?? 0) + segTime;

  /** Warm the next segment's decode so the ended→next handoff is instant. */
  const preloadNext = (index: number) => {
    const next = steps[index + 1];
    if (!next) return;
    if (!preloadRef.current) preloadRef.current = new Audio();
    if (preloadRef.current.src !== next.audio) {
      preloadRef.current.preload = "auto";
      preloadRef.current.src = next.audio;
    }
  };

  const startPlayback = (audio: HTMLAudioElement, token: number) => {
    audio.playbackRate = stateRef.current.speed;
    const attempt = audio.play();
    if (attempt) {
      attempt.catch(() => {
        // A play() interrupted by a newer load/seek is expected; only
        // surface a real failure (and only if still the current load).
        if (loadTokenRef.current === token) setPlaying(false);
      });
    }
    setPlaying(true);
  };

  const loadSegment = (index: number, autoplay: boolean, at = 0) => {
    const audio = audioRef.current;
    const step = steps[index];
    if (!audio || !step) return;
    const token = ++loadTokenRef.current;
    setSegment(index);
    setFinished(false);
    setSegTime(at);
    preloadNext(index);

    if (loadedIndexRef.current === index && audio.readyState >= 1) {
      // Same segment already loaded: just reposition.
      if (Math.abs(audio.currentTime - at) > 0.05) audio.currentTime = at;
      if (autoplay) startPlayback(audio, token);
      else {
        audio.pause();
        setPlaying(false);
      }
      return;
    }

    loadedIndexRef.current = index;
    audio.src = step.audio;
    audio.load();
    // Wait for THIS segment to be playable before seeking/playing.
    // (The old code checked readyState synchronously after changing
    // src, saw the previous segment's metadata, called play() into a
    // half-loaded element, the promise rejected, and playback died
    // at every step boundary.)
    const onCanPlay = () => {
      if (loadTokenRef.current !== token) return;
      if (at > 0) audio.currentTime = at;
      if (autoplay) startPlayback(audio, token);
      else setPlaying(false);
    };
    audio.addEventListener("canplay", onCanPlay, { once: true });
    if (autoplay) setPlaying(true);
  };

  loadSegmentRef.current = loadSegment;

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (finished) {
      loadSegment(0, true);
      return;
    }
    if (playing) {
      loadTokenRef.current++;
      audio.pause();
      setPlaying(false);
    } else if (loadedIndexRef.current !== segment || audio.readyState < 1) {
      loadSegment(segment, true, segTime);
    } else {
      startPlayback(audio, loadTokenRef.current);
    }
  };

  const seek = (t: number) => {
    const clamped = Math.max(0, Math.min(total - 0.05, t));
    let idx = steps.length - 1;
    for (let i = 0; i < steps.length; i++) {
      if (clamped < (offsets[i] ?? 0) + (steps[i]?.duration ?? 0)) {
        idx = i;
        break;
      }
    }
    loadSegment(idx, stateRef.current.playing, clamped - (offsets[idx] ?? 0));
  };

  const cycleSpeed = () => {
    const next = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : 1;
    setSpeed(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  const close = () => {
    loadTokenRef.current++;
    audioRef.current?.pause();
    setPlaying(false);
    setOpen(false);
  };

  const fullscreen = () => {
    const el = frameRef.current;
    if (el && document.fullscreenEnabled) void el.requestFullscreen().catch(() => {});
  };

  // Lazy explanations: fetch the per-question JSON once, on first open.
  const ensureLoaded = async (): Promise<boolean> => {
    if (steps.length > 0) return true;
    if (!questionId) return false;
    setLoading(true);
    setLoadError(false);
    try {
      const base = import.meta.env.BASE_URL || "/";
      const res = await fetch(`${base}explanations/${questionId}.json`);
      if (!res.ok) throw new Error(String(res.status));
      const doc = (await res.json()) as Explanation;
      if (!doc.steps?.length) throw new Error("empty");
      setLoaded(doc);
      return true;
    } catch {
      setLoadError(true);
      return false;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (loaded && pendingPlayRef.current) {
      pendingPlayRef.current = false;
      setOpen(true);
      // steps state updates this render; loadSegment reads steps closure,
      // so defer to next tick when the new steps are in scope.
      const t = setTimeout(() => loadSegmentRef.current(0, true), 0);
      return () => clearTimeout(t);
    }
  }, [loaded]);

  // Keep the newest board line in view as steps are written.
  useEffect(() => {
    const board = boardRef.current;
    if (board) board.scrollTo({ top: board.scrollHeight, behavior: "smooth" });
  }, [segment, open]);

  // Pause when the question changes / component unmounts.
  useEffect(
    () => () => {
      loadTokenRef.current++;
      audioRef.current?.pause();
      if (preloadRef.current) preloadRef.current.src = "";
    },
    [],
  );

  const fmt = (s: number) =>
    `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  return (
    <div className="mt-5">
      <audio
        ref={audioRef}
        preload="none"
        onTimeUpdate={(e) => setSegTime(e.currentTarget.currentTime)}
        onEnded={() => {
          const { segment: cur } = stateRef.current;
          if (loadedIndexRef.current !== cur) return;
          if (cur < steps.length - 1) loadSegment(cur + 1, true);
          else {
            setPlaying(false);
            setFinished(true);
          }
        }}
      />
      {!open ? (
        locked ? (
          <div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="flex min-h-14 cursor-not-allowed items-center justify-center gap-2.5 rounded-2xl bg-[#e8e8ea] px-5 py-3 text-center text-base font-extrabold text-[#8a8a91]"
            >
              <Lock className="h-5 w-5 shrink-0" />
              <span dir="rtl" lang="ar">الفيديو: حل الأول عشان يفتح</span>
              <span className="shrink-0 rounded-full bg-white/60 px-2.5 py-1 text-xs font-bold tabular-nums">
                {fmt(total)}
              </span>
            </button>
            <button
              type="button"
              onClick={async () => {
                onUrgent?.();
                if (steps.length > 0) {
                  setOpen(true);
                  loadSegment(0, true);
                } else {
                  pendingPlayRef.current = true;
                  if (!(await ensureLoaded())) pendingPlayRef.current = false;
                }
              }}
              aria-expanded={false}
              className="flex min-h-14 items-center justify-center gap-2.5 rounded-2xl border-2 border-amber-400 bg-amber-100 px-5 py-3 text-center text-base font-extrabold text-amber-900 transition-transform active:scale-[0.99]"
            >
              {loading ? (
                <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
              ) : (
                <Zap className="h-5 w-5 shrink-0" />
              )}
              <span dir="rtl" lang="ar">
                {loading
                  ? "بيحمّل الشرح…"
                  : loadError
                    ? "دوس تاني عشان الشرح يشتغل"
                    : "مستعجل مفيش وقت عايز الفيديو دلوقتي"}
              </span>
            </button>
          </div>
          <p
            dir="rtl"
            lang="ar"
            className="mt-2.5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-left text-sm font-semibold text-amber-900"
          >
            نصيحة: الأفضل تسيبه وترجعله بعدين عشان تحله بنفسك
          </p>
          </div>
        ) : (
        <button
          type="button"
          onClick={async () => {
            if (steps.length > 0) {
              setOpen(true);
              loadSegment(0, true);
            } else {
              pendingPlayRef.current = true;
              if (!(await ensureLoaded())) pendingPlayRef.current = false;
            }
          }}
          aria-expanded={false}
          className="flex w-full items-center gap-4 rounded-2xl bg-[#131315] px-5 py-4 text-left text-white shadow-[0_12px_30px_rgba(19,19,21,0.25)] transition-transform active:scale-[0.99]"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e3b9df] text-[#131315]">
            {loading ? (
              <Loader2 className="h-6 w-6 animate-spin" />
            ) : (
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold whitespace-nowrap sm:text-lg">
              {loading ? "Loading explanation…" : loadError ? "Tap to retry explanation" : "Watch explanation"}
            </span>
            <span dir="rtl" lang="ar" className="block text-left text-sm font-semibold whitespace-nowrap text-white/75">
              شرح فيديو بالعامية المصرية
            </span>
          </span>
          <span className="shrink-0 rounded-full bg-white/12 px-3 py-1 text-xs font-bold tabular-nums">
            {fmt(total)}
          </span>
        </button>
        )
      ) : (
        <div
          ref={frameRef}
          className="overflow-hidden rounded-2xl border-2 border-[#131315] bg-white shadow-[0_16px_40px_rgba(19,19,21,0.18)] [&:fullscreen]:flex [&:fullscreen]:flex-col [&:fullscreen]:rounded-none [&:fullscreen]:border-0 [&:fullscreen_.expl-board]:max-h-none"
        >
          {/* Player header */}
          <div className="flex items-center gap-2 bg-[#131315] px-4 py-2.5 text-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#e3b9df] text-[#131315]">
              <Play className="ml-px h-3.5 w-3.5 fill-current" />
            </span>
            <p className="min-w-0 flex-1 truncate text-sm font-bold">
              Explanation
              <span dir="rtl" lang="ar" className="hidden font-semibold text-white/70 sm:inline">
                {" "}· شرح بالعامية
              </span>
            </p>
            <span className="rounded-full bg-white/12 px-2.5 py-0.5 text-xs font-bold tabular-nums">
              Step {Math.min(segment + 1, steps.length)} / {steps.length}
            </span>
            <button
              type="button"
              onClick={fullscreen}
              aria-label="Fullscreen explanation"
              className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/12"
            >
              <Maximize className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={close}
              aria-label="Close explanation"
              className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/12"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Whiteboard: lines accumulate, newest writes in */}
          <div
            ref={boardRef}
            className="expl-board board-grid max-h-[46vh] flex-1 overflow-y-auto px-4 py-4 sm:px-6"
            aria-live="polite"
          >
            <div className="flex min-h-40 flex-col gap-3.5">
              {steps.slice(0, segment + 1).map((step, i) => {
                const isFinal = i === steps.length - 1;
                const isNewest = i === segment && !finished;
                return (
                  <div
                    key={i}
                    className={
                      isFinal
                        ? "rounded-2xl border-2 border-[#b04a9e] bg-[#f7eaf5] px-4 py-3"
                        : "px-1"
                    }
                  >
                    {isFinal && (
                      <p className="mb-1 text-[11px] font-extrabold tracking-[0.14em] text-[#b04a9e] uppercase">
                        Final answer
                      </p>
                    )}
                    <div className={isNewest ? "expl-write-in" : undefined}>
                      <Tex latex={step.latex} display className="text-sm sm:text-lg" />
                    </div>
                  </div>
                );
              })}
              {finished && (
                <p dir="rtl" lang="ar" className="px-1 text-right text-base font-bold text-[#2f5aa8]">
                  خلص الشرح — جرّب تحلها بنفسك على البورد اللي تحت
                </p>
              )}
            </div>
          </div>

          {/* Caption: exactly what the voice is saying */}
          <p
            dir="rtl"
            lang="ar"
            className="border-t border-[var(--border)] bg-[#fbfcfe] px-4 py-3 text-right text-[15px] leading-relaxed font-semibold sm:px-6"
          >
            {steps[segment]?.caption}
          </p>

          {/* Controls */}
          <div className="flex items-center gap-2 bg-[#131315] px-3 py-2.5 pb-safe text-white sm:gap-3 sm:px-4">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? "Pause explanation" : finished ? "Replay explanation" : "Play explanation"}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#e3b9df] text-[#131315]"
            >
              {playing ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="ml-0.5 h-5 w-5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => loadSegment(0, true)}
              aria-label="Restart explanation"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-white/12"
            >
              <RotateCcw className="h-4.5 w-4.5" />
            </button>
            <span className="shrink-0 text-xs font-bold tabular-nums">
              {fmt(globalTime)} / {fmt(total)}
            </span>
            <input
              type="range"
              min={0}
              max={total}
              step={0.1}
              value={globalTime}
              onChange={(e) => seek(Number(e.target.value))}
              aria-label="Explanation progress"
              className="min-w-0 flex-1 accent-[#e3b9df]"
            />
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`Playback speed ${speed}x, tap to change`}
              className="shrink-0 rounded-full bg-white/12 px-2.5 py-1.5 text-xs font-extrabold tabular-nums"
            >
              {speed}×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize, Pause, Play, RotateCcw, X } from "lucide-react";
import { Tex } from "./Tex";
import type { Explanation } from "../data/explanations";

/**
 * Whiteboard explanation player (pilot): a big "Watch explanation"
 * button expands an inline board where each solution line is written
 * in exactly when its Egyptian Arabic narration segment starts.
 * One audio segment per step keeps writing and voice in sync by
 * construction — lines never appear on an evenly-spread timer.
 */
export function ExplanationPlayer({ explanation }: { explanation: Explanation }) {
  const steps = explanation.steps;
  const offsets = useMemo(() => {
    const out: number[] = [];
    let acc = 0;
    for (const s of steps) {
      out.push(acc);
      acc += s.duration;
    }
    return out;
  }, [steps]);
  const total = (offsets[offsets.length - 1] ?? 0) + (steps[steps.length - 1]?.duration ?? 0);

  const [open, setOpen] = useState(false);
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

  const globalTime = finished ? total : (offsets[segment] ?? 0) + segTime;

  const loadSegment = (index: number, autoplay: boolean, at = 0) => {
    const audio = audioRef.current;
    const step = steps[index];
    if (!audio || !step) return;
    setSegment(index);
    setFinished(false);
    setSegTime(at);
    if (audio.src !== step.audio) audio.src = step.audio;
    audio.playbackRate = stateRef.current.speed;
    const start = () => {
      if (at > 0) audio.currentTime = at;
      if (autoplay) {
        void audio.play().catch(() => setPlaying(false));
        setPlaying(true);
      } else {
        setPlaying(false);
      }
    };
    if (audio.readyState >= 1) start();
    else audio.addEventListener("loadedmetadata", start, { once: true });
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (finished) {
      loadSegment(0, true);
      return;
    }
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      if (!audio.src) {
        loadSegment(segment, true);
        return;
      }
      audio.playbackRate = speed;
      void audio.play().catch(() => setPlaying(false));
      setPlaying(true);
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
    audioRef.current?.pause();
    setPlaying(false);
    setOpen(false);
  };

  const fullscreen = () => {
    const el = frameRef.current;
    if (el && document.fullscreenEnabled) void el.requestFullscreen().catch(() => {});
  };

  // Keep the newest board line in view as steps are written.
  useEffect(() => {
    const board = boardRef.current;
    if (board) board.scrollTo({ top: board.scrollHeight, behavior: "smooth" });
  }, [segment, open]);

  // Pause when the question changes / component unmounts.
  useEffect(() => () => audioRef.current?.pause(), []);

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
          if (cur < steps.length - 1) loadSegment(cur + 1, true);
          else {
            setPlaying(false);
            setFinished(true);
          }
        }}
      />
      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            loadSegment(0, true);
          }}
          aria-expanded={false}
          className="flex w-full items-center gap-4 rounded-2xl bg-[#131315] px-5 py-4 text-left text-white shadow-[0_12px_30px_rgba(19,19,21,0.25)] transition-transform active:scale-[0.99]"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#e3b9df] text-[#131315]">
            <Play className="ml-0.5 h-6 w-6 fill-current" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-extrabold whitespace-nowrap sm:text-lg">
              Watch explanation
            </span>
            <span dir="rtl" lang="ar" className="block text-left text-sm font-semibold whitespace-nowrap text-white/75">
              شرح فيديو بالعامية المصرية
            </span>
          </span>
          <span className="shrink-0 rounded-full bg-white/12 px-3 py-1 text-xs font-bold tabular-nums">
            {fmt(total)}
          </span>
        </button>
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

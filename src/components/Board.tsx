import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Eraser,
  Grid2x2,
  Hand,
  Lock,
  LockOpen,
  Maximize,
  Minus,
  PenLine,
  Plus,
  Rows3,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  loadHandwriting,
  saveHandwriting,
  type SavedView,
} from "./handwritingStorage";

interface Point {
  x: number;
  y: number;
}
interface Stroke {
  color: string;
  /** Width in world units (screen width / scale at draw time). */
  width: number;
  erase: boolean;
  points: Point[];
}
interface View {
  scale: number;
  tx: number;
  ty: number;
}

const COLORS = [
  { name: "Black pen", value: "#131315" },
  { name: "Blue pen", value: "#2f5aa8" },
  { name: "Pink pen", value: "#b04a9e" },
];
const SIZES = [
  { name: "Fine pen", value: 3, screenWidth: 2.5 },
  { name: "Medium pen", value: 5, screenWidth: 4.5 },
  { name: "Thick pen", value: 9, screenWidth: 8 },
];
type Bg = "grid" | "lined" | "plain";

/**
 * The board is a fixed-size world (world coordinates) viewed through a
 * scale + pan transform. Strokes are stored in world coordinates, so
 * zooming, panning, and resizing the board box never stretch existing
 * writing — they only change which part of the world is visible and how
 * large it appears. The world is much larger than the visible box:
 * zoom in to write, zoom out, pan to empty space beside it, keep going.
 */
const WORLD_W = 3600;
const WORLD_H = 2600;
/** World units across the screen at 100% zoom. */
const BASE_VISIBLE_W = 1200;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const GRID_STEP = 50;
const LINED_STEP = 90;
const LOCK_STORAGE_KEY = "math1-board-zoom-locked";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function Board({
  questionId,
  epoch,
}: {
  questionId: string;
  /** Handwriting epoch at mount; a full reset bumps it so this board
   * cannot re-save deleted handwriting when it unmounts. */
  epoch: number;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const historyRef = useRef<Stroke[][]>([]);
  const viewRef = useRef<View>({ scale: 0.5, tx: 0, ty: 0 });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const initializedRef = useRef(false);
  const pointersRef = useRef(new Map<number, { x: number; y: number; type: string }>());
  const drawIdRef = useRef<number | null>(null);
  const panRef = useRef<{ id: number; lastX: number; lastY: number } | null>(null);
  const pinchRef = useRef<{
    startDist: number;
    startMid: Point;
    startView: View;
  } | null>(null);
  const lastPenAt = useRef(0);
  const spaceRef = useRef(false);
  // Handwriting persistence (per question, on this device).
  const epochRef = useRef(epoch);
  const loadedRef = useRef(false);
  const interactedRef = useRef(false);
  const dirtyRef = useRef(false);
  const mountedRef = useRef(true);
  const saveTimerRef = useRef<number | null>(null);
  const pendingViewRef = useRef<SavedView | null>(null);

  const [color, setColor] = useState(COLORS[0]?.value ?? "#131315");
  const [size, setSize] = useState(5);
  const [erasing, setErasing] = useState(false);
  const [bg, setBg] = useState<Bg>("grid");
  const [tall, setTall] = useState(false);
  const [handTool, setHandTool] = useState(false);
  const [panning, setPanning] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [locked, setLocked] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(LOCK_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [, setStrokeCount] = useState(0);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "restored">("idle");

  const bgRef = useRef(bg);
  bgRef.current = bg;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;

  const baseScale = useCallback(() => {
    const w = sizeRef.current.w;
    return w > 0 ? w / BASE_VISIBLE_W : 0.5;
  }, []);

  const clampScale = useCallback(
    (scale: number) => clamp(scale, baseScale() * MIN_ZOOM, baseScale() * MAX_ZOOM),
    [baseScale],
  );

  const clampPan = useCallback((view: View): View => {
    const { w, h } = sizeRef.current;
    if (w === 0 || h === 0) return view;
    const margin = 64;
    const worldScreenW = WORLD_W * view.scale;
    const worldScreenH = WORLD_H * view.scale;
    const tx =
      worldScreenW <= w
        ? (w - worldScreenW) / 2
        : clamp(view.tx, w - worldScreenW - margin, margin);
    const ty =
      worldScreenH <= h
        ? (h - worldScreenH) / 2
        : clamp(view.ty, h - worldScreenH - margin, margin);
    return { scale: view.scale, tx, ty };
  }, []);

  const setupCtx = useCallback((canvas: HTMLCanvasElement | null) => {
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return null;
    const { dpr } = sizeRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }, []);

  const drawBackground = useCallback(() => {
    const ctx = setupCtx(bgCanvasRef.current);
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    const { scale, tx, ty } = viewRef.current;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#ececf0";
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    const mode = bgRef.current;
    if (mode !== "plain") {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, WORLD_W, WORLD_H);
      ctx.clip();
      ctx.lineWidth = 1 / scale;
      const x0 = clamp(-tx / scale, 0, WORLD_W);
      const x1 = clamp((w - tx) / scale, 0, WORLD_W);
      const y0 = clamp(-ty / scale, 0, WORLD_H);
      const y1 = clamp((h - ty) / scale, 0, WORLD_H);
      if (mode === "grid") {
        ctx.strokeStyle = "rgba(138, 173, 219, 0.35)";
        ctx.beginPath();
        for (let x = Math.floor(x0 / GRID_STEP) * GRID_STEP; x <= x1; x += GRID_STEP) {
          ctx.moveTo(x, y0);
          ctx.lineTo(x, y1);
        }
        for (let y = Math.floor(y0 / GRID_STEP) * GRID_STEP; y <= y1; y += GRID_STEP) {
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
        }
        ctx.stroke();
      } else {
        ctx.strokeStyle = "rgba(138, 173, 219, 0.55)";
        ctx.beginPath();
        for (let y = Math.floor(y0 / LINED_STEP) * LINED_STEP; y <= y1; y += LINED_STEP) {
          if (y === 0) continue;
          ctx.moveTo(x0, y);
          ctx.lineTo(x1, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.strokeStyle = "#d5d5dc";
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeRect(0, 0, WORLD_W, WORLD_H);
    ctx.restore();
  }, [setupCtx]);

  const strokePath = useCallback(
    (ctx: CanvasRenderingContext2D, stroke: Stroke, points: Point[]) => {
      const first = points[0];
      if (!first) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = stroke.width;
      if (stroke.erase) {
        ctx.globalCompositeOperation = "destination-out";
        ctx.strokeStyle = "rgba(0,0,0,1)";
        ctx.fillStyle = "rgba(0,0,0,1)";
      } else {
        ctx.strokeStyle = stroke.color;
        ctx.fillStyle = stroke.color;
      }
      if (points.length === 1) {
        ctx.beginPath();
        ctx.arc(first.x, first.y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < points.length; i++) {
          const p = points[i];
          if (p) ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    },
    [],
  );

  const drawInk = useCallback(() => {
    const ctx = setupCtx(inkCanvasRef.current);
    if (!ctx) return;
    const { w, h } = sizeRef.current;
    const { scale, tx, ty } = viewRef.current;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);
    for (const stroke of strokesRef.current) strokePath(ctx, stroke, stroke.points);
    ctx.restore();
  }, [setupCtx, strokePath]);

  const drawAll = useCallback(() => {
    drawBackground();
    drawInk();
  }, [drawBackground, drawInk]);

  /** Draw only the newest points of the active stroke (fast path). */
  const drawSegment = useCallback(
    (stroke: Stroke, fromIndex: number) => {
      const ctx = setupCtx(inkCanvasRef.current);
      if (!ctx) return;
      const { scale, tx, ty } = viewRef.current;
      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);
      strokePath(ctx, stroke, stroke.points.slice(Math.max(0, fromIndex - 1)));
      ctx.restore();
    },
    [setupCtx, strokePath],
  );

  const currentSavedView = useCallback((): SavedView => {
    const { w, h } = sizeRef.current;
    const { scale, tx, ty } = viewRef.current;
    return {
      zoom: scale / baseScale(),
      cx: (w / 2 - tx) / scale,
      cy: (h / 2 - ty) / scale,
    };
  }, [baseScale]);

  const viewFromSaved = useCallback(
    (saved: SavedView): View => {
      const { w, h } = sizeRef.current;
      const scale = clampScale(baseScale() * saved.zoom);
      return { scale, tx: w / 2 - saved.cx * scale, ty: h / 2 - saved.cy * scale };
    },
    [baseScale, clampScale],
  );

  const flushSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const strokes = strokesRef.current;
    // Before the saved board has loaded, only flush strokes the
    // student actually just wrote — never delete a saved board we
    // have not seen yet (e.g. a zoom tap in the first milliseconds).
    if (!loadedRef.current && !(interactedRef.current && strokes.length > 0)) return;
    dirtyRef.current = false;
    void saveHandwriting(questionId, strokes, currentSavedView(), epochRef.current).then(
      () => {
        if (mountedRef.current && strokes.length > 0) setSaveState("saved");
      },
    );
  }, [questionId, currentSavedView]);

  const scheduleSave = useCallback(() => {
    // Mark dirty even before loading finishes, so leaving the
    // question in that window still flushes new strokes on unmount.
    dirtyRef.current = true;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushSave, 500);
  }, [flushSave]);

  const applyView = useCallback(
    (next: View) => {
      viewRef.current = clampPan(next);
      setZoomPct(Math.round((viewRef.current.scale / baseScale()) * 100));
      drawAll();
      scheduleSave();
    },
    [baseScale, clampPan, drawAll, scheduleSave],
  );

  const zoomAt = useCallback(
    (cx: number, cy: number, factor: number) => {
      if (lockedRef.current) return;
      const view = viewRef.current;
      const scale = clampScale(view.scale * factor);
      if (scale === view.scale) return;
      const ratio = scale / view.scale;
      applyView({
        scale,
        tx: cx - (cx - view.tx) * ratio,
        ty: cy - (cy - view.ty) * ratio,
      });
    },
    [applyView, clampScale],
  );

  const zoomCenter = useCallback(
    (factor: number) => {
      const { w, h } = sizeRef.current;
      zoomAt(w / 2, h / 2, factor);
    },
    [zoomAt],
  );

  const resetView = useCallback(() => {
    if (lockedRef.current) return;
    applyView({ scale: baseScale(), tx: 0, ty: 0 });
  }, [applyView, baseScale]);

  const fitView = useCallback(() => {
    if (lockedRef.current) return;
    const { w, h } = sizeRef.current;
    if (w === 0 || h === 0) return;
    const scale = Math.min(w / WORLD_W, h / WORLD_H);
    applyView({
      scale,
      tx: (w - WORLD_W * scale) / 2,
      ty: (h - WORLD_H * scale) / 2,
    });
  }, [applyView]);

  // Size the canvases to the box. Resizing (More space, window resize)
  // keeps scale and pan untouched — it only reveals more of the world,
  // so existing writing is never stretched.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      if (w === 0 || h === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      sizeRef.current = { w, h, dpr };
      for (const canvas of [bgCanvasRef.current, inkCanvasRef.current]) {
        if (canvas) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
      }
      if (!initializedRef.current) {
        initializedRef.current = true;
        viewRef.current = pendingViewRef.current
          ? clampPan(viewFromSaved(pendingViewRef.current))
          : clampPan({ scale: w / BASE_VISIBLE_W, tx: 0, ty: 0 });
        pendingViewRef.current = null;
      } else {
        viewRef.current = clampPan(viewRef.current);
      }
      setZoomPct(Math.round((viewRef.current.scale / baseScale()) * 100));
      drawAll();
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [baseScale, clampPan, drawAll, viewFromSaved]);

  useEffect(() => {
    drawBackground();
  }, [bg, drawBackground]);

  // Ctrl/Cmd + wheel (and trackpad pinch, which browsers send as such)
  // zooms at the cursor. Plain wheel still scrolls the page.
  useEffect(() => {
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (lockedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      zoomAt(
        e.clientX - rect.left,
        e.clientY - rect.top,
        Math.exp(-e.deltaY * 0.0018),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Restore this question's saved handwriting (and zoom/pan) exactly
  // as it was left. If the student starts writing before the load
  // resolves, their new strokes win and get saved instead.
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void loadHandwriting(questionId).then((saved) => {
      if (cancelled) return;
      loadedRef.current = true;
      if (interactedRef.current) {
        scheduleSave();
        return;
      }
      if (saved && saved.strokes.length > 0) {
        strokesRef.current = saved.strokes;
        historyRef.current = [];
        setStrokeCount(saved.strokes.length);
        setSaveState("restored");
        if (saved.view) {
          if (initializedRef.current) {
            // Direct apply (bypasses the zoom lock: this is the
            // student's own saved view, not a new zoom gesture).
            viewRef.current = clampPan(viewFromSaved(saved.view));
            setZoomPct(Math.round((viewRef.current.scale / baseScale()) * 100));
          } else {
            pendingViewRef.current = saved.view;
          }
        }
      }
      drawAll();
    });
    const flushOnHide = () => flushSave();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushSave();
    };
    window.addEventListener("pagehide", flushOnHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.removeEventListener("pagehide", flushOnHide);
      document.removeEventListener("visibilitychange", onVisibility);
      // Leaving the question: save immediately, don't wait for the
      // debounce. After a full reset the epoch guard in storage
      // stops this from resurrecting deleted handwriting.
      flushSave();
    };
    // Mount-only: QuestionView is keyed by question id, so each
    // question gets a fresh board.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reportInk = useCallback(() => {
    setStrokeCount(strokesRef.current.length);
  }, []);

  const toLocal = (e: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const toWorld = (local: Point): Point => {
    const { scale, tx, ty } = viewRef.current;
    return {
      x: clamp((local.x - tx) / scale, 0, WORLD_W),
      y: clamp((local.y - ty) / scale, 0, WORLD_H),
    };
  };

  const cancelActiveStroke = () => {
    if (drawIdRef.current === null) return;
    drawIdRef.current = null;
    strokesRef.current.pop();
    historyRef.current.pop();
    drawInk();
    reportInk();
    scheduleSave();
  };

  const touchPointers = () =>
    [...pointersRef.current.entries()].filter(([, p]) => p.type === "touch");

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const local = toLocal(e);
    if (e.pointerType === "pen") {
      lastPenAt.current = Date.now();
      // Pen takes over from a finger stroke (palm that landed first).
      if (drawIdRef.current !== null && drawIdRef.current !== e.pointerId) {
        cancelActiveStroke();
      }
    }
    // Palm rejection: ignore touch while a pen is in use.
    if (e.pointerType === "touch" && Date.now() - lastPenAt.current < 800) return;
    if (e.pointerType === "mouse" && e.button === 2) return;

    pointersRef.current.set(e.pointerId, { ...local, type: e.pointerType });
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    // Second finger: pinch to zoom + pan (unless locked).
    if (e.pointerType === "touch" && !locked) {
      const touches = touchPointers();
      if (touches.length === 2) {
        const a = touches[0]?.[1];
        const b = touches[1]?.[1];
        if (a && b) {
          cancelActiveStroke();
          panRef.current = null;
          setPanning(false);
          pinchRef.current = {
            startDist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
            startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            startView: { ...viewRef.current },
          };
          return;
        }
      }
    }

    if (drawIdRef.current !== null || panRef.current !== null || pinchRef.current) return;

    const wantPan = handTool || spaceRef.current || e.button === 1;
    if (wantPan) {
      if (locked) return;
      panRef.current = { id: e.pointerId, lastX: local.x, lastY: local.y };
      setPanning(true);
      return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;

    historyRef.current.push([...strokesRef.current]);
    if (historyRef.current.length > 40) historyRef.current.shift();
    const pressure =
      e.pointerType === "pen" && e.pressure > 0 ? 0.55 + e.pressure * 0.9 : 1;
    const screenWidth = erasing
      ? 30
      : (SIZES.find((s) => s.value === size)?.screenWidth ?? 4.5) * pressure;
    const stroke: Stroke = {
      color,
      // Screen-constant pen: zoomed-in writing stays proportionally
      // thin in the world, so it reads normally when zoomed back out.
      width: screenWidth / viewRef.current.scale,
      erase: erasing,
      points: [toWorld(local)],
    };
    strokesRef.current.push(stroke);
    interactedRef.current = true;
    drawIdRef.current = e.pointerId;
    drawSegment(stroke, 0);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const local = toLocal(e);
    if (e.pointerType === "pen" && e.buttons > 0) lastPenAt.current = Date.now();
    const tracked = pointersRef.current.get(e.pointerId);
    if (tracked) pointersRef.current.set(e.pointerId, { ...local, type: tracked.type });

    if (pinchRef.current) {
      const touches = touchPointers();
      const a = touches[0]?.[1];
      const b = touches[1]?.[1];
      if (a && b) {
        e.preventDefault();
        const pinch = pinchRef.current;
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const scale = clampScale(pinch.startView.scale * (dist / pinch.startDist));
        // Keep the world point that was under the starting midpoint
        // under the current midpoint: pinch zooms and pans together.
        const wx = (pinch.startMid.x - pinch.startView.tx) / pinch.startView.scale;
        const wy = (pinch.startMid.y - pinch.startView.ty) / pinch.startView.scale;
        applyView({ scale, tx: mid.x - wx * scale, ty: mid.y - wy * scale });
      }
      return;
    }

    if (panRef.current?.id === e.pointerId) {
      e.preventDefault();
      const dx = local.x - panRef.current.lastX;
      const dy = local.y - panRef.current.lastY;
      panRef.current.lastX = local.x;
      panRef.current.lastY = local.y;
      const view = viewRef.current;
      applyView({ scale: view.scale, tx: view.tx + dx, ty: view.ty + dy });
      return;
    }

    if (drawIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const stroke = strokesRef.current[strokesRef.current.length - 1];
    if (!stroke) return;
    const fromIndex = stroke.points.length;
    const events =
      typeof e.nativeEvent.getCoalescedEvents === "function"
        ? e.nativeEvent.getCoalescedEvents()
        : [e.nativeEvent];
    const rect = e.currentTarget.getBoundingClientRect();
    for (const ev of events) {
      stroke.points.push(
        toWorld({ x: ev.clientX - rect.left, y: ev.clientY - rect.top }),
      );
    }
    drawSegment(stroke, fromIndex);
  };

  const endPointer = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (e.pointerType === "pen") lastPenAt.current = Date.now();
    if (pinchRef.current && touchPointers().length < 2) {
      // Remaining finger stays inert until it lifts and presses again,
      // so the view doesn't jump when a pinch ends.
      pinchRef.current = null;
    }
    if (panRef.current?.id === e.pointerId) {
      panRef.current = null;
      setPanning(false);
    }
    if (drawIdRef.current === e.pointerId) {
      drawIdRef.current = null;
      reportInk();
      scheduleSave();
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === " ") {
      if (!locked) {
        spaceRef.current = true;
        e.preventDefault();
      }
    } else if (e.key === "+" || e.key === "=") {
      zoomCenter(1.25);
    } else if (e.key === "-" || e.key === "_") {
      zoomCenter(0.8);
    } else if (e.key === "0") {
      resetView();
    }
  };

  const undo = () => {
    const prev = historyRef.current.pop();
    if (prev) strokesRef.current = prev;
    else strokesRef.current.pop();
    interactedRef.current = true;
    drawInk();
    reportInk();
    scheduleSave();
  };

  const clear = () => {
    if (strokesRef.current.length === 0) return;
    historyRef.current.push([...strokesRef.current]);
    strokesRef.current = [];
    interactedRef.current = true;
    drawInk();
    reportInk();
    setSaveState("idle");
    // Empty strokes delete this question's saved handwriting.
    scheduleSave();
  };

  const toggleLock = () => {
    setLocked((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(LOCK_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Storage unavailable; the lock still applies for this visit.
      }
      return next;
    });
    if (!locked) {
      setHandTool(false);
      pinchRef.current = null;
      panRef.current = null;
      setPanning(false);
    }
  };

  const toolBtn = (active: boolean, disabled = false) =>
    `flex h-10 w-10 items-center justify-center rounded-xl border text-sm transition-colors ${
      active
        ? "border-[#131315] bg-[#131315] text-white"
        : "border-[var(--border)] bg-white text-[#131315] hover:bg-[#f2f2f4]"
    } ${disabled ? "cursor-not-allowed opacity-40 hover:bg-white" : ""}`;

  const divider = <span className="mx-1 hidden h-6 w-px bg-[var(--border)] sm:block" />;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {COLORS.map((c) => (
          <button
            key={c.value}
            type="button"
            aria-label={c.name}
            aria-pressed={!erasing && color === c.value}
            onClick={() => {
              setColor(c.value);
              setErasing(false);
              setHandTool(false);
            }}
            className={`flex h-10 w-10 items-center justify-center rounded-xl border ${
              !erasing && color === c.value
                ? "border-[#131315] ring-2 ring-[#131315]/20"
                : "border-[var(--border)]"
            } bg-white`}
          >
            <span
              className="h-5 w-5 rounded-full border border-black/10"
              style={{ backgroundColor: c.value }}
            />
          </button>
        ))}
        {divider}
        {SIZES.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-label={s.name}
            aria-pressed={!erasing && size === s.value}
            onClick={() => {
              setSize(s.value);
              setErasing(false);
              setHandTool(false);
            }}
            className={toolBtn(!erasing && size === s.value)}
          >
            <span
              className="rounded-full bg-current"
              style={{ width: s.value + 3, height: s.value + 3 }}
            />
          </button>
        ))}
        <button
          type="button"
          aria-label="Eraser"
          aria-pressed={erasing}
          onClick={() => {
            setErasing((v) => !v);
            setHandTool(false);
          }}
          className={toolBtn(erasing)}
        >
          <Eraser className="h-5 w-5" />
        </button>
        {divider}
        <button type="button" aria-label="Undo" onClick={undo} className={toolBtn(false)}>
          <Undo2 className="h-5 w-5" />
        </button>
        <button type="button" aria-label="Clear board" onClick={clear} className={toolBtn(false)}>
          <Trash2 className="h-5 w-5" />
        </button>
        {divider}
        <button
          type="button"
          aria-label="Grid background"
          aria-pressed={bg === "grid"}
          onClick={() => setBg("grid")}
          className={toolBtn(bg === "grid")}
        >
          <Grid2x2 className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Lined background"
          aria-pressed={bg === "lined"}
          onClick={() => setBg("lined")}
          className={toolBtn(bg === "lined")}
        >
          <Rows3 className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Plain background"
          aria-pressed={bg === "plain"}
          onClick={() => setBg("plain")}
          className={toolBtn(bg === "plain")}
        >
          <Square className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label={tall ? "Standard board height" : "Taller board"}
          aria-pressed={tall}
          onClick={() => setTall((v) => !v)}
          className={`${toolBtn(tall)} !w-auto px-3 text-xs font-semibold`}
        >
          <PenLine className="mr-1.5 h-4 w-4" />
          {tall ? "Standard" : "More space"}
        </button>
        {divider}
        <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[var(--dim)]">Zoom</span>
        <button
          type="button"
          aria-label="Zoom out"
          disabled={locked}
          onClick={() => zoomCenter(0.8)}
          className={toolBtn(false, locked)}
        >
          <Minus className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Reset zoom to 100 percent"
          title="Reset zoom to 100%"
          disabled={locked}
          onClick={resetView}
          className={`${toolBtn(false, locked)} !w-14 text-xs font-bold tabular-nums`}
        >
          {zoomPct}%
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={locked}
          onClick={() => zoomCenter(1.25)}
          className={toolBtn(false, locked)}
        >
          <Plus className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Fit whole board"
          title="Fit whole board"
          disabled={locked}
          onClick={fitView}
          className={toolBtn(false, locked)}
        >
          <Maximize className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label="Move board"
          title="Move board — drag to pan"
          aria-pressed={handTool}
          disabled={locked}
          onClick={() => setHandTool((v) => !v)}
          className={toolBtn(handTool, locked)}
        >
          <Hand className="h-5 w-5" />
        </button>
        <button
          type="button"
          aria-label={locked ? "Unlock zoom" : "Lock zoom"}
          title={
            locked
              ? "Zoom is locked — tap to unlock"
              : "Lock zoom so the view stays fixed while writing"
          }
          aria-pressed={locked}
          onClick={toggleLock}
          className={`${toolBtn(locked)} !w-auto px-3 text-xs font-semibold`}
        >
          {locked ? (
            <Lock className="mr-1.5 h-4 w-4" />
          ) : (
            <LockOpen className="mr-1.5 h-4 w-4" />
          )}
          {locked ? "Locked" : "Lock zoom"}
        </button>
        </div>
      </div>
      <div
        ref={wrapRef}
        className={`relative overflow-hidden rounded-2xl border border-[var(--border)] shadow-[inset_0_1px_3px_rgba(19,19,21,0.06)] ${
          tall ? "h-[540px] sm:h-[760px]" : "h-[360px] sm:h-[500px] lg:h-[540px]"
        }`}
      >
        <canvas ref={bgCanvasRef} aria-hidden="true" className="absolute inset-0 block h-full w-full" />
        <canvas
          ref={inkCanvasRef}
          tabIndex={0}
          aria-label="Smart board — write your steps here. Pinch or use the zoom buttons to zoom, drag with the move tool to pan."
          className={`absolute inset-0 block h-full w-full touch-none select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8aaddb] ${
            panning ? "cursor-grabbing" : handTool ? "cursor-grab" : "cursor-crosshair"
          }`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (e.key === " ") spaceRef.current = false;
          }}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      <p aria-live="polite" className="mt-2 text-xs font-medium text-[var(--dim)]">
        {saveState === "restored"
          ? "Restored your saved handwriting for this question — it stays saved on this device."
          : saveState === "saved"
            ? "Handwriting saved on this device for this question."
            : "Your handwriting is saved automatically on this device, separately for each question."}
      </p>
      <p className="mt-1 text-xs text-[var(--dim)]">
        {locked
          ? "Zoom is locked — the view stays fixed while you write. Tap Locked to unlock."
          : "Write with stylus, finger, or mouse. Pinch (or Ctrl + scroll) to zoom in and write, zoom out, then drag with the hand tool — or two fingers — to move to empty space and keep going. Lock zoom if you want the view to stay put."}
      </p>
    </div>
  );
}

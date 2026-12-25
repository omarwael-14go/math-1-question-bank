import { useLayoutEffect, useMemo, useRef } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

function render(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
    });
  } catch {
    return "";
  }
}

/**
 * Split a LaTeX string that mixes \text{...} wording with math into
 * segments, so word problems read as a paragraph with inline math
 * instead of one overflowing display line.
 */
function splitTextSegments(latex: string): { text: boolean; value: string }[] {
  const segments: { text: boolean; value: string }[] = [];
  let i = 0;
  let math = "";
  const flushMath = () => {
    if (math.trim()) segments.push({ text: false, value: math });
    math = "";
  };
  while (i < latex.length) {
    if (latex.startsWith("\\text{", i) || latex.startsWith("\\textbf{", i)) {
      flushMath();
      const open = latex.indexOf("{", i);
      let depth = 0;
      let j = open;
      for (; j < latex.length; j++) {
        if (latex[j] === "{") depth++;
        else if (latex[j] === "}") {
          depth--;
          if (depth === 0) break;
        }
      }
      segments.push({ text: true, value: latex.slice(open + 1, j) });
      i = j + 1;
    } else {
      math += latex[i];
      i++;
    }
  }
  flushMath();
  return segments;
}

/**
 * Scales rendered math down (never up) so a long expression fits its
 * card on a phone. KaTeX is em-based, so adjusting the wrapper
 * font-size scales the whole expression. Scaling stops at `minScale`
 * so the math stays readable; anything still wider than the card
 * (e.g. one huge fraction that cannot wrap) scrolls horizontally
 * inside the card instead of being clipped.
 */
function useFitToWidth(deps: unknown[], minScale: number) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Neither scrollWidth (misses left overflow of centered display
      // math) nor the inline wrapper's rect (reports container width)
      // gives the expression width. KaTeX lays an expression out as
      // .base segments; their union is the true rendered width. Inline
      // math that wraps into lines already fits, so it stays unscaled.
      el.style.fontSize = "";
      el.style.overflowX = "hidden";
      delete el.dataset.texScroll;
      const available = el.clientWidth;
      const baseFontPx = parseFloat(getComputedStyle(el).fontSize) || 16;
      let minLeft = Infinity;
      let maxRight = -Infinity;
      el.querySelectorAll(".katex-html > .base").forEach((node) => {
        const r = node.getBoundingClientRect();
        if (r.width > 0) {
          if (r.left < minLeft) minLeft = r.left;
          if (r.right > maxRight) maxRight = r.right;
        }
      });
      const needed = maxRight > minLeft ? maxRight - minLeft : 0;
      if (available > 0 && needed > available) {
        const scale = (available / needed) * 0.99;
        const applied = Math.max(minScale, scale);
        el.style.fontSize = `${baseFontPx * applied}px`;
        if (scale < minScale) {
          // Too long to shrink readably: keep the readable size and let
          // the expression scroll sideways within its card. Display
          // math is left-aligned in this state (theme.css) so the start
          // is visible and the rest is reachable by scrolling.
          el.style.overflowX = "auto";
          el.dataset.texScroll = "true";
        }
      }
    };
    fit();
    // KaTeX webfonts change glyph widths once they arrive; refit then.
    if (typeof document !== "undefined" && document.fonts?.ready) {
      let cancelled = false;
      void document.fonts.ready.then(() => {
        if (!cancelled) fit();
      });
      const parent0 = el.parentElement;
      if (parent0 && typeof ResizeObserver !== "undefined") {
        const ro0 = new ResizeObserver(fit);
        ro0.observe(parent0);
        return () => {
          cancelled = true;
          ro0.disconnect();
        };
      }
      return () => {
        cancelled = true;
      };
    }
    const parent = el.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

export function Tex({
  latex,
  display = false,
  fit = false,
  className = "",
}: {
  latex: string;
  display?: boolean;
  /** Shrink to fit the container width (display math always fits). */
  fit?: boolean;
  className?: string;
}) {
  const hasWording = latex.includes("\\text{") || latex.includes("\\textbf{");
  const html = useMemo(
    () => (hasWording ? "" : render(latex, display)),
    [latex, display, hasWording],
  );
  const segments = useMemo(
    () => (hasWording ? splitTextSegments(latex) : []),
    [latex, hasWording],
  );
  // Display math starts larger, so it can shrink a little further
  // before scrolling; choices start at body size.
  const fitRef = useFitToWidth([latex, display, fit], display ? 0.55 : 0.62);

  if (hasWording) {
    return (
      <span className={`tex-inline leading-relaxed ${className}`}>
        {segments.map((seg, idx) =>
          seg.text ? (
            <span key={idx}>{seg.value}</span>
          ) : (
            <span
              key={idx}
              dangerouslySetInnerHTML={{ __html: render(seg.value, false) }}
            />
          ),
        )}
      </span>
    );
  }

  if (display || fit) {
    return (
      <span
        ref={fitRef}
        className={`${display ? "tex-display" : "tex-inline"} block w-full max-w-full overflow-hidden ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <span
      className={`tex-inline ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

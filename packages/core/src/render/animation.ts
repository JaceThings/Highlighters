import type {
  Disconnect,
  MarkGeometry,
  ResolvedAnimation,
  RenderEnvironment,
  Box,
} from "../types.js";
import { hasGlobal } from "../internal/dom.js";
import { applyBoxPosition, hiddenDiv, setStyleOnce, setVendorPrefixed } from "./renderer.js";

type Easer = (t: number) => number;

const EASE_OUT = [0, 0, 0.58, 1];
const NAMED_EASINGS = new Map<string, number[]>([
  ["ease", [0.25, 0.1, 0.25, 1]],
  ["ease-in", [0.42, 0, 1, 1]],
  ["ease-out", EASE_OUT],
  ["ease-in-out", [0.42, 0, 0.58, 1]],
]);

function cubicBezierEaser(p1x: number, p1y: number, p2x: number, p2y: number): Easer {
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 6; i++) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-4) break;
      const d = slopeX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    if (t < 0 || t > 1 || Math.abs(sampleX(t) - x) >= 1e-3) {
      let low = 0;
      let high = 1;
      for (let i = 0; i < 20; i++) {
        t = (low + high) / 2;
        if (sampleX(t) < x) low = t;
        else high = t;
      }
      t = (low + high) / 2;
    }
    return sampleY(t);
  };
}

function parseEasing(easing: ResolvedAnimation["easing"]): Easer {
  if (easing === "linear") return (t) => t;
  const m = /cubic-bezier\(([^)]+)\)/.exec(easing);
  const parsed = m ? m[1].split(",").map(Number) : null;
  const pts =
    NAMED_EASINGS.get(easing) ??
    (parsed && parsed.length === 4 && parsed.every(Number.isFinite) ? parsed : EASE_OUT);
  return cubicBezierEaser(pts[0], pts[1], pts[2], pts[3]);
}

const FADE_IN_MS = 50;

type BandFor = (seed: number) => HTMLElement | null;

interface DrawItem {
  node: HTMLElement;
  box: Box;
  full: string;
  build: (front: number) => string;
  width: number;
  minFront: number;
  startMs: number;
}

function drawItems(bandFor: BandFor, lines: MarkGeometry[], stagger: number): DrawItem[] {
  const items: DrawItem[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const node = bandFor(line.seed);
    if (!node) continue;
    items.push({
      node,
      box: line.box,
      full: line.clipPath,
      build: line.clipAtFront,
      width: line.box.width,
      minFront: line.minFront,
      startMs: i * stagger,
    });
  }
  return items;
}

function showFull(items: DrawItem[]): void {
  for (const it of items) {
    setVendorPrefixed(it.node, "clip-path", it.full);
    setStyleOnce(it.node, "opacity", "");
  }
}

function primeClosed(items: DrawItem[]): void {
  for (const it of items) setVendorPrefixed(it.node, "clip-path", it.build(0));
}

export type DrawOnHandle = Disconnect & {
  retarget: (lines: MarkGeometry[], animation?: ResolvedAnimation) => void;
  replay: () => void;
};

export function applyDrawOn(
  container: HTMLElement,
  bandFor: BandFor,
  lines: MarkGeometry[],
  animation: ResolvedAnimation,
  env: RenderEnvironment,
): DrawOnHandle {
  const still = env.prefersReducedMotion || !hasGlobal("requestAnimationFrame");
  const inView = new Set<Element>();
  let items = drawItems(bandFor, lines, animation.stagger);
  let ease = parseEasing(animation.easing);
  let duration = 1;
  let fadeMs = 0;
  let raf = 0;
  let startTime = 0;
  let last = 0;
  let observer: IntersectionObserver | null = null;
  let played = false;
  const sentinels: HTMLElement[] = [];

  function stopWatching(): void {
    observer?.disconnect();
    observer = null;
    for (const sentinel of sentinels.splice(0)) sentinel.remove();
    inView.clear();
  }

  // A waiting band is clipped to nothing, which browsers never count as in view, so an unclipped twin is watched.
  function placeSentinels(): void {
    if (!observer) return;
    for (const extra of sentinels.splice(items.length)) {
      observer.unobserve(extra);
      inView.delete(extra);
      extra.remove();
    }
    for (let i = 0; i < items.length; i++) {
      const existing = sentinels[i];
      const sentinel = existing ?? hiddenDiv(container.ownerDocument);
      applyBoxPosition(sentinel, items[i].box);
      if (existing) continue;
      sentinel.style.pointerEvents = "none";
      sentinels.push(sentinel);
      container.appendChild(sentinel);
      observer.observe(sentinel);
    }
  }

  function paint(now: number): boolean {
    let done = true;
    for (const it of items) {
      const elapsed = now - startTime - it.startMs;
      const t = elapsed / duration;
      if (t >= 1) {
        setVendorPrefixed(it.node, "clip-path", it.full);
        setStyleOnce(it.node, "opacity", "");
        continue;
      }
      done = false;
      const p = t <= 0 ? 0 : ease(t);
      const front = p <= 0 ? 0 : it.minFront + p * (it.width - it.minFront);
      setVendorPrefixed(it.node, "clip-path", it.build(front));
      setStyleOnce(it.node, "opacity", elapsed >= fadeMs ? "" : (Math.max(0, elapsed) / fadeMs).toFixed(3));
    }
    return done;
  }

  function frame(now: number): void {
    if (startTime === 0) startTime = now;
    last = now;
    raf = paint(now) ? 0 : requestAnimationFrame(frame);
  }

  function stop(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function play(): void {
    stop();
    played = true;
    if (!animation.repeat) stopWatching();
    if (still || !animation.draw) {
      showFull(items);
      return;
    }
    ease = parseEasing(animation.easing);
    duration = Math.max(1, animation.duration);
    fadeMs = Math.min(FADE_IN_MS, duration * 0.5);
    startTime = 0;
    last = 0;
    primeClosed(items);
    raf = requestAnimationFrame(frame);
  }

  if (items.length === 0) played = true;
  else if (!still && animation.draw && animation.trigger === "in-view" && hasGlobal("IntersectionObserver")) {
    primeClosed(items);
    observer = new IntersectionObserver((entries) => {
      const wasInView = inView.size > 0;
      for (const entry of entries) {
        if (entry.isIntersecting) inView.add(entry.target);
        else inView.delete(entry.target);
      }
      if (wasInView || inView.size === 0 || (played && !animation.repeat)) return;
      play();
    }, { threshold: animation.threshold, rootMargin: animation.rootMargin });
    placeSentinels();
  } else play();

  return Object.assign(() => {
    stop();
    stopWatching();
    showFull(items);
  }, {
    retarget(next: MarkGeometry[], nextAnimation = animation): void {
      animation = nextAnimation;
      items = drawItems(bandFor, next, animation.stagger);
      placeSentinels();
      if (raf !== 0) {
        if (last !== 0) paint(last);
        else primeClosed(items);
        return;
      }
      if (played) showFull(items);
      else primeClosed(items);
    },
    replay: play,
  });
}

import type {
  Disconnect,
  GroupHandle,
  HighlightOptions,
  LineRect,
  LineSpeedProfile,
  MarkGeometry,
  MarkHandle,
  RenderContext,
  Renderer,
  RendererTier,
  ResolvedOptions,
  SnapMode,
  Target,
} from "../types.js";
import { mergeOptions, resolveOptions } from "../config/merge.js";
import { buildMarkGeometry } from "../geometry/mark-space.js";
import { hashU32 } from "../geometry/rng.js";
import { snapRangeToBounds } from "../geometry/snap.js";
import { toRanges } from "../targeting/normalize.js";
import { collectPageRanges, excludeMarkedSubtrees } from "../targeting/include-exclude.js";
import { rangesToLineRects } from "../targeting/line-rects.js";
import { SelectionVelocityTracker } from "../targeting/velocity.js";
import { findSelectionAnchor } from "../targeting/anchor.js";
import { createMutationWatcher, createReflowObserver, observeContent } from "../targeting/observers.js";
import { createOverlayContainer, ensurePositioned, teardownContainer } from "./renderer.js";
import { detectEnvironment, selectTier } from "./tier-select.js";
import { createSvgRenderer } from "./tier-a-svg.js";
import { createCssRenderer } from "./tier-b-css.js";
import { createHighlightApiRenderer } from "./tier-c-highlight-api.js";
import { applyDrawOn } from "./animation.js";
import { createMarkHandle } from "./mark-handle.js";
import { hasDom, hasGlobal } from "../internal/dom.js";

const INERT_HANDLE: MarkHandle = {
  tier: "css",
  show() {},
  hide() {},
  update() {},
  remove() {},
  isShowing: () => false,
};

const RENDERERS: Record<RendererTier, () => Renderer> = {
  svg: createSvgRenderer,
  css: createCssRenderer,
  "highlight-api": createHighlightApiRenderer,
};

function defaultSnap(target: Target): SnapMode {
  if (!(target instanceof Object) || target instanceof Element) return "line";
  if (hasGlobal("Range") && target instanceof Range) return "word";
  if (hasGlobal("Selection") && target instanceof Selection) return "word";
  return "text" in target ? "word" : "line";
}

function snapRanges(ranges: Range[], mode: SnapMode): Range[] {
  return mode === "none" ? ranges : ranges.map((r) => snapRangeToBounds(r, mode));
}

function elementOf(node: Node): Element | null {
  return node instanceof Element ? node : node.parentElement;
}

function reflowTargets(host: HTMLElement, ranges: Range[]): Element[] {
  const seen = new Set<Element>([host]);
  for (const range of ranges) {
    for (const node of [range.startContainer, range.endContainer, range.commonAncestorContainer]) {
      const el = elementOf(node);
      if (el) seen.add(el);
    }
  }
  return [...seen];
}

function blockOf(el: Element): Element {
  let current = el;
  while (current.parentElement) {
    const display = getComputedStyle(current).display;
    const parentDisplay = getComputedStyle(current.parentElement).display;
    if (!/^(inline|contents|ruby)/.test(display) && !/flex|grid/.test(parentDisplay)) break;
    current = current.parentElement;
  }
  return current;
}

function contentRoots(ranges: Range[]): Set<Element> {
  const ends = new Set(ranges.flatMap((range) => [elementOf(range.startContainer), elementOf(range.endContainer)]));
  const roots = new Set<Element>();
  for (const el of ends) if (el) roots.add(blockOf(el));
  return roots;
}

function hostFor(ranges: Range[]): HTMLElement | null {
  for (const range of ranges) {
    const el = elementOf(range.commonAncestorContainer);
    if (el) return el.ownerDocument.body ?? el.ownerDocument.documentElement;
  }
  return null;
}

function hostScale(container: HTMLElement, origin: DOMRect): number {
  const scale = origin.width / container.offsetWidth;
  const uniform = Math.abs(origin.height - container.offsetHeight * scale) <= Math.max(2, scale);
  return Math.abs(origin.width - container.offsetWidth) > 1 && uniform ? scale : 1;
}

function measureLines(
  ranges: Range[],
  container: HTMLElement,
  cachedOrigin?: DOMRect,
  anchorHost?: HTMLElement,
): LineRect[] {
  if (ranges.length === 0) return [];
  const origin = cachedOrigin ?? container.getBoundingClientRect();
  const hostRect = anchorHost?.getBoundingClientRect();
  const lineRects = rangesToLineRects(
    ranges,
    undefined,
    origin.top,
    anchorHost && hostRect
      ? { scope: anchorHost, columnBounds: { left: hostRect.left, right: hostRect.right } }
      : undefined,
  );
  const scale = hostScale(container, origin);
  for (const rect of lineRects) {
    rect.left = (rect.left - origin.left) / scale;
    rect.top = (rect.top - origin.top) / scale;
    rect.width /= scale;
    rect.height /= scale;
  }
  return lineRects;
}

function linesToGeometry(
  locals: LineRect[],
  options: ResolvedOptions,
  flowReversed = false,
  profileFor?: (local: LineRect) => LineSpeedProfile | undefined,
): MarkGeometry[] {
  return locals.map((local) => {
    const seed = options.seed == null ? local.seed : hashU32(options.seed + local.seed);
    return buildMarkGeometry(local, options, seed, flowReversed, profileFor?.(local));
  });
}

function isSelectionBackward(selection: Selection): boolean {
  const { anchorNode, focusNode } = selection;
  if (selection.isCollapsed || !anchorNode || !focusNode) return false;
  const range = (anchorNode.ownerDocument ?? document).createRange();
  range.setStart(anchorNode, selection.anchorOffset);
  range.collapse(true);
  return range.comparePoint(focusNode, selection.focusOffset) < 0;
}

interface MarkSources {
  collect?: () => Range[];
  elements?: Element[];
  cleanup?: Disconnect[];
}

function mountMark(
  ranges: Range[],
  userOptions: HighlightOptions,
  resolved: ResolvedOptions,
  host: HTMLElement | null = hostFor(ranges),
  { collect, elements = [], cleanup = [] }: MarkSources = {},
): MarkHandle {
  if (!host) return INERT_HANDLE;

  const container = createOverlayContainer(host);
  const env = detectEnvironment();
  let activeRanges = ranges;
  let cached: { snap: SnapMode; lines: LineRect[] } | null = null;
  const measured = (snap: SnapMode): LineRect[] => {
    if (container.parentElement !== host) host.appendChild(container);
    if (cached?.snap !== snap) cached = { snap, lines: measureLines(snapRanges(activeRanges, snap), container) };
    return cached.lines;
  };
  const tierFor = (opts: ResolvedOptions): RendererTier =>
    selectTier(opts.renderer, env, opts.renderer === "auto" ? measured(opts.snap).length : 0);
  let renderer = RENDERERS[tierFor(resolved)]();
  const buildContext = (): RenderContext => ({
    container,
    options: resolved,
    ranges: activeRanges,
    lines: renderer.tier === "highlight-api" ? [] : linesToGeometry(measured(resolved.snap), resolved),
  });
  const initialContext = buildContext();
  renderer.mount(initialContext);

  const anim = applyDrawOn(container, (seed) => renderer.bandFor(seed), initialContext.lines, resolved.animation, env);
  const refresh = (): void => {
    if (elements.length > 0) activeRanges = elements.flatMap((el) => toRanges(el));
    cached = null;
    const ctx = buildContext();
    renderer.update(ctx);
    anim.retarget(ctx.lines);
  };
  const watch = (): Disconnect => {
    if (renderer.tier === "highlight-api") return observeContent(new Set(elements), refresh);
    const stopContent = collect ? () => {} : observeContent(contentRoots(activeRanges), refresh);
    const stopReflow = createReflowObserver(reflowTargets(host, activeRanges), refresh);
    return () => { stopContent(); stopReflow(); };
  };
  let stopWatching = watch();

  return createMarkHandle({
    options: resolved,
    userOptions,
    get renderer() { return renderer; },
    container,
    reflow: () => stopWatching(),
    cleanup: [anim, ...cleanup],
    replay: anim.replay,
    retarget: anim.retarget,
    rebuild: (opts) => {
      const switched = opts.renderer !== resolved.renderer;
      Object.assign(resolved, opts);
      if (collect) {
        activeRanges = collect();
        cached = null;
      }
      if (collect || switched) {
        const nextTier = tierFor(resolved);
        if (nextTier !== renderer.tier) {
          renderer.unmount();
          renderer = RENDERERS[nextTier]();
          stopWatching();
          stopWatching = watch();
        }
      }
      return buildContext();
    },
  });
}

export function highlight(
  target: Target,
  options?: HighlightOptions,
  host?: HTMLElement | null,
): MarkHandle {
  if (!hasDom()) return INERT_HANDLE;

  const userOptions: HighlightOptions = { snap: defaultSnap(target), ...options };
  const resolved = resolveOptions(userOptions);
  const ranges = toRanges(target).map((range) => (range === target ? range.cloneRange() : range));
  if (ranges.length === 0) return INERT_HANDLE;
  const elements = typeof target === "string" || target instanceof Element
    ? ranges.map((range) => elementOf(range.startContainer)).filter((el): el is Element => !!el)
    : [];

  return mountMark(ranges, userOptions, resolved, host ?? undefined, { elements });
}

export function highlightAll(options?: HighlightOptions): MarkHandle {
  if (!hasDom()) return INERT_HANDLE;

  const root = document.body ?? document.documentElement;
  const userOptions: HighlightOptions = { snap: "line", ...options };
  const resolved = resolveOptions(userOptions);

  const collect = (): Range[] => {
    const ranges = collectPageRanges({ root });
    for (const el of root.querySelectorAll("[data-highlight]")) ranges.push(...excludeMarkedSubtrees(toRanges(el)));
    return ranges;
  };

  let handle: MarkHandle;
  const watcher = createMutationWatcher(root, () => handle.update({}));
  handle = mountMark(collect(), userOptions, resolved, root, { collect, cleanup: [watcher] });
  return handle;
}

const CLEAR_FADE_MS = 200;
const activeSelection = new WeakMap<Document, MarkHandle>();

export function highlightSelection(options?: HighlightOptions): MarkHandle {
  if (!hasDom()) return INERT_HANDLE;

  const env = detectEnvironment();
  if (env.coarsePointer) return INERT_HANDLE;
  activeSelection.get(document)?.remove();

  let userOptions: HighlightOptions = { snap: "word", ...options };
  let resolved = resolveOptions(userOptions);
  let currentHost: HTMLElement | null = null;
  let container: HTMLElement | null = null;
  let reflowDisconnect: Disconnect = () => {};
  let contentDisconnect: Disconnect = () => {};
  let renderer: Renderer | null = null;
  let currentRanges: Range[] = [];
  let rafId = 0;
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  let showing = true;

  const ensureAnchor = (anchor: HTMLElement): boolean => {
    if (container?.parentElement === anchor) return false;
    if (container) {
      ensurePositioned(anchor);
      anchor.appendChild(container);
    } else {
      container = createOverlayContainer(anchor, "selection");
    }
    currentHost = anchor;
    return true;
  };

  const tracker = env.prefersReducedMotion ? null : new SelectionVelocityTracker();
  let dragging = false;
  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || (e.pointerType !== "mouse" && e.pointerType !== "pen")) return;
    dragging = true;
    tracker?.reset();
  };
  const endDrag = (): void => {
    if (rafId) renderNow();
    dragging = false;
  };
  if (tracker) {
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", endDrag, true);
    document.addEventListener("pointercancel", endDrag, true);
    window.addEventListener("blur", endDrag);
  }

  const rebuild = (ranges: Range[], flowReversed: boolean, origin?: DOMRect): RenderContext => {
    const snapped = snapRanges(ranges, resolved.snap);
    const scale = hostScale(container!, origin ?? container!.getBoundingClientRect());
    const profileFor =
      tracker && resolved.speed.enabled && dragging
        ? (local: LineRect): LineSpeedProfile | undefined =>
            tracker.profileForLine(
              { top: local.top * scale, height: local.height * scale, left: local.left * scale, width: local.width * scale },
              resolved.speed,
            )
        : undefined;
    const lines = linesToGeometry(
      measureLines(snapped, container!, origin, currentHost ?? undefined),
      resolved,
      flowReversed,
      profileFor,
    );
    return { container: container!, options: resolved, lines, ranges };
  };

  const fadeTargets = (): HTMLElement[] => {
    const targets: HTMLElement[] = [];
    if (container) targets.push(container);
    if (renderer?.layer) targets.push(renderer.layer);
    return targets;
  };
  const resetFade = (targets: HTMLElement[]): void => {
    for (const el of targets) {
      el.style.transition = "";
      el.style.opacity = "";
    }
  };

  const sample = (): void => {
    if (!tracker || !dragging || !resolved.speed.enabled || !container) return;
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) return;
    const origin = container.getBoundingClientRect();
    tracker.recordSample(selection, origin.left, origin.top, performance.now(), resolved.speed.smoothing);
  };

  const renderSelection = (): void => {
    const selection = document.getSelection();
    const ranges: Range[] = [];
    let flowReversed = false;
    if (selection && !selection.isCollapsed) {
      flowReversed = isSelectionBackward(selection);
      for (let i = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i).cloneRange());
    }
    const painted = excludeMarkedSubtrees(ranges);
    if (painted.length === 0) contentDisconnect();
    const cleared = painted.length === 0 && currentRanges.length > 0;
    currentRanges = painted;

    if (cleared && resolved.fadeOnClear && renderer && !env.prefersReducedMotion) {
      const targets = fadeTargets();
      for (const el of targets) {
        el.style.transition = `opacity ${CLEAR_FADE_MS}ms ease-out`;
        el.style.opacity = "0";
      }
      clearTimer = setTimeout(() => {
        clearTimer = null;
        if (!container) return;
        renderer?.update(rebuild([], false));
        resetFade(targets);
      }, CLEAR_FADE_MS);
      return;
    }
    if (painted.length === 0 && clearTimer !== null) return;
    if (clearTimer !== null) {
      clearTimeout(clearTimer);
      clearTimer = null;
    }
    resetFade(fadeTargets());

    if (painted.length > 0) {
      const anchor = findSelectionAnchor(painted[0].commonAncestorContainer);
      if (ensureAnchor(anchor)) {
        reflowDisconnect();
        reflowDisconnect = createReflowObserver(reflowTargets(anchor, painted), () => {
          if (currentRanges.length > 0) renderNow();
        });
      }
      contentDisconnect();
      contentDisconnect = observeContent(contentRoots(painted), () => {
        if (currentRanges.length > 0) renderNow();
      });
    }
    if (!container) return;

    const context = rebuild(painted, flowReversed, container.getBoundingClientRect());
    if (renderer) {
      renderer.update(context);
    } else {
      renderer = RENDERERS[selectTier(resolved.renderer, env, context.lines.length)]();
      renderer.mount(context);
      if (!showing) renderer.setVisible?.(false);
    }
  };

  const renderNow = (): void => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    renderSelection();
  };
  const onSelectionChange = (): void => {
    sample();
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderSelection();
    });
  };
  document.addEventListener("selectionchange", onSelectionChange);
  renderSelection();

  let removed = false;
  const handle: MarkHandle = {
    get tier() {
      return renderer?.tier ?? "css";
    },
    show(): void {
      if (removed) return;
      showing = true;
      renderer?.setVisible?.(true);
    },
    hide(): void {
      if (removed) return;
      showing = false;
      renderer?.setVisible?.(false);
    },
    isShowing(): boolean {
      return showing && !removed && currentRanges.length > 0;
    },
    update(opts: Partial<HighlightOptions>): void {
      if (removed) return;
      const previousRenderer = resolved.renderer;
      userOptions = mergeOptions(userOptions, opts);
      resolved = resolveOptions(userOptions);
      if (previousRenderer !== resolved.renderer) {
        renderer?.unmount();
        renderer = null;
      }
      renderNow();
    },
    remove(): void {
      if (removed) return;
      removed = true;
      showing = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (clearTimer !== null) clearTimeout(clearTimer);
      reflowDisconnect();
      contentDisconnect();
      document.removeEventListener("selectionchange", onSelectionChange);
      if (tracker) {
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("pointerup", endDrag, true);
        document.removeEventListener("pointercancel", endDrag, true);
        window.removeEventListener("blur", endDrag);
        tracker.reset();
      }
      renderer?.unmount();
      renderer = null;
      if (container) {
        teardownContainer(container);
        container = null;
        currentHost = null;
      }
      if (activeSelection.get(document) === handle) activeSelection.delete(document);
    },
  };
  activeSelection.set(document, handle);
  return handle;
}

export function group(handles: MarkHandle[]): GroupHandle {
  const marks = [...handles];
  return {
    get marks(): MarkHandle[] {
      return marks;
    },
    show(): void {
      for (const handle of marks) handle.show();
    },
    hide(): void {
      for (const handle of marks) handle.hide();
    },
    remove(): void {
      for (const handle of marks) handle.remove();
    },
  };
}

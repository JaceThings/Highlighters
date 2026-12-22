import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toRanges } from "../src/targeting/normalize.js";
import { findSelectionAnchor } from "../src/targeting/anchor.js";
import { findTextRanges } from "../src/targeting/text-search.js";
import {
  collectPageRanges,
  excludeMarkedSubtrees,
  isExcluded,
} from "../src/targeting/include-exclude.js";
import {
  computeAnchor,
  mergeRectsByLine,
  rangesToLineRects,
} from "../src/targeting/line-rects.js";
import {
  createMutationWatcher,
  createReflowObserver,
} from "../src/targeting/observers.js";
import { highlightAll } from "../src/render/highlight.js";

function setBody(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function rangeText(range: Range): string {
  return range.toString();
}

function firstText(el: Element): Text {
  const node = el.firstChild;
  if (!(node instanceof Text)) throw new Error("expected the element to start with a text node");
  return node;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return new DOMRect(left, top, width, height);
}

class TestRectList extends Array<DOMRect> implements DOMRectList {
  item(index: number): DOMRect | null {
    return this[index] ?? null;
  }
}

function domRectList(rects: DOMRect[]): DOMRectList {
  const list = new TestRectList();
  list.push(...rects);
  return list;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("selection anchor fallback", () => {
  it("uses the selected article or the enclosing page region", () => {
    setBody(`<article id="first"><p>one</p></article><article id="second"><p id="selected">two</p></article>`);
    const selected = document.querySelector("#selected")!;
    expect(findSelectionAnchor(selected)).toBe(document.querySelector("#second"));
    expect(findSelectionAnchor(document.body.querySelector("#first")!.parentElement!)).toBe(document.body);
    setBody(`<article id="only"><p>one</p></article>`);
    expect(findSelectionAnchor(document.body)).toBe(document.querySelector("#only"));
    setBody(`<main><article>one</article><article>two</article></main>`);
    expect(findSelectionAnchor(document.body)).toBe(document.querySelector("main"));
  });
});

describe("toRanges - V1 normalization per input type", () => {
  it("normalizes an Element to a range over its content (R6a)", () => {
    const body = setBody(`<p id="t">hello world</p>`);
    const el = body.querySelector("#t")!;
    const ranges = toRanges(el);
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("hello world");
  });

  it("normalizes a CSS selector to one range per matched element (R6a)", () => {
    setBody(`<p class="x">one</p><p class="x">two</p><p>skip</p>`);
    const ranges = toRanges(".x");
    expect(ranges).toHaveLength(2);
    expect(ranges.map(rangeText)).toEqual(["one", "two"]);
  });

  it("returns the given Range directly (R6b)", () => {
    const body = setBody(`<p>abcdef</p>`);
    const text = firstText(body.querySelector("p")!);
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 4);
    const ranges = toRanges(range);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]).toBe(range);
    expect(rangeText(ranges[0])).toBe("bcd");
  });

  it("drops a collapsed Range", () => {
    const body = setBody(`<p>abc</p>`);
    const text = firstText(body.querySelector("p")!);
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 1);
    expect(toRanges(range)).toEqual([]);
  });

  it("normalizes a Selection to its non-collapsed ranges (R6b)", () => {
    const body = setBody(`<p>selected text</p>`);
    const text = firstText(body.querySelector("p")!);
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 8);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    const ranges = toRanges(selection);
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("selected");
  });

  it("normalizes a TextTarget to a range per match (R6c)", () => {
    setBody(`<p>cat dog cat</p>`);
    const ranges = toRanges({ text: "cat" });
    expect(ranges).toHaveLength(2);
    expect(ranges.every((r) => rangeText(r) === "cat")).toBe(true);
  });

  it("normalizes a TextTarget with a RegExp under a custom root (R6c)", () => {
    const body = setBody(`<div id="root">a1 b2</div><div>c3</div>`);
    const root = body.querySelector("#root")!;
    const ranges = toRanges({ text: /\w\d/g, root });
    expect(ranges.map(rangeText)).toEqual(["a1", "b2"]);
  });

  it("normalizes a PageTarget to ranges over its text (R6d)", () => {
    const body = setBody(`<article id="a"><p>one</p><p>two</p></article>`);
    const root = body.querySelector("#a")!;
    const ranges = toRanges({ root });
    expect(ranges.map(rangeText)).toEqual(["one", "two"]);
  });

  it("returns [] for an unmatched selector without throwing", () => {
    setBody(`<p>x</p>`);
    expect(toRanges(".nope")).toEqual([]);
  });

  it("returns [] for an invalid selector without throwing", () => {
    setBody(`<p>x</p>`);
    expect(() => toRanges(":::invalid")).not.toThrow();
    expect(toRanges(":::invalid")).toEqual([]);
  });

  it("returns [] for an empty string target", () => {
    expect(toRanges("")).toEqual([]);
  });
});

describe("include/exclude - structural exclusion precedence (R7)", () => {
  it("excludes a subtree nested inside an included ancestor", () => {
    const body = setBody(`
      <article id="a">
        <p>keep this</p>
        <pre><code>skip code</code></pre>
        <p>keep that</p>
      </article>
    `);
    const root = body.querySelector("#a")!;
    const ranges = collectPageRanges({ root, exclude: ["code"] });
    const text = ranges.map(rangeText).join(" | ");
    expect(text).toContain("keep this");
    expect(text).toContain("keep that");
    expect(text).not.toContain("skip code");
  });

  it("honors data-highlight-exclude on a subtree", () => {
    const body = setBody(`
      <div id="a">
        <span>visible</span>
        <span data-highlight-exclude><b>hidden</b> text</span>
      </div>
    `);
    const root = body.querySelector("#a")!;
    const ranges = collectPageRanges({ root });
    const text = ranges.map(rangeText).join(" ");
    expect(text).toContain("visible");
    expect(text).not.toContain("hidden");
    expect(text).not.toContain("text");
  });

  it("exclusion wins even when the node also matches an include selector", () => {
    const body = setBody(`
      <div id="a">
        <section class="inc"><p>included</p></section>
        <section class="inc exc"><p class="inc">conflicted</p></section>
      </div>
    `);
    const root = body.querySelector("#a")!;
    const ranges = collectPageRanges({
      root,
      include: [".inc"],
      exclude: [".exc"],
    });
    const text = ranges.map(rangeText).join(" ");
    expect(text).toContain("included");
    expect(text).not.toContain("conflicted");
  });

  it("with include selectors, only included subtrees are collected", () => {
    const body = setBody(`
      <div id="a">
        <p class="want">yes</p>
        <p>no</p>
      </div>
    `);
    const root = body.querySelector("#a")!;
    const ranges = collectPageRanges({ root, include: [".want"] });
    expect(ranges.map(rangeText)).toEqual(["yes"]);
  });

  it("isExcluded matches the node's own element and ancestors", () => {
    const body = setBody(`
      <div class="drop"><p><span id="leaf">x</span></p></div>
      <div><p><span id="ok">y</span></p></div>
    `);
    const leaf = body.querySelector("#leaf")!;
    const ok = body.querySelector("#ok")!;
    expect(isExcluded(leaf, [".drop"])).toBe(true);
    expect(isExcluded(ok, [".drop"])).toBe(false);
    expect(isExcluded(leaf.firstChild!, [".drop"])).toBe(true);
  });

  it("collectPageRanges defaults the root to document.body", () => {
    setBody(`<p>body text</p>`);
    const ranges = collectPageRanges({});
    expect(ranges.map(rangeText)).toEqual(["body text"]);
  });

  it("collectPageRanges skips text in non-rendered subtrees (<script>/<style>)", () => {
    const root = setBody(`<style>.x{color:red}</style><p>visible</p><script>var x=1</script>`);
    const ranges = collectPageRanges({ root });
    expect(ranges.map(rangeText)).toEqual(["visible"]);
  });
});

describe("excludeMarkedSubtrees - carves data-highlight-exclude from selection ranges", () => {
  function contentsRange(el: Element): Range {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r;
  }

  it("drops a paper in the middle, keeping the text before and after", () => {
    const body = setBody(`
      <p>before</p>
      <div data-highlight-exclude><p>quote</p></div>
      <p>after</p>
    `);
    const out = excludeMarkedSubtrees([contentsRange(body)]);
    const text = out.map(rangeText).join(" | ");
    expect(text).toContain("before");
    expect(text).toContain("after");
    expect(text).not.toContain("quote");
  });

  it("drops everything when the whole range sits inside an excluded subtree", () => {
    const body = setBody(`<div data-highlight-exclude><p>only quote</p></div>`);
    const excluded = body.querySelector("[data-highlight-exclude]")!;
    expect(excludeMarkedSubtrees([contentsRange(excluded)])).toEqual([]);
  });

  it("returns the range untouched when nothing is opted out", () => {
    const body = setBody(`<p>a</p><p>b</p>`);
    const range = contentsRange(body);
    const out = excludeMarkedSubtrees([range]);
    expect(out).toHaveLength(1);
    expect(rangeText(out[0])).toContain("a");
    expect(rangeText(out[0])).toContain("b");
  });

  it("carves multiple papers, keeping each gap between them", () => {
    const body = setBody(`
      <p>one</p>
      <div data-highlight-exclude><p>q1</p></div>
      <p>two</p>
      <div data-highlight-exclude><p>q2</p></div>
      <p>three</p>
    `);
    const text = excludeMarkedSubtrees([contentsRange(body)]).map(rangeText).join(" | ");
    expect(text).toContain("one");
    expect(text).toContain("two");
    expect(text).toContain("three");
    expect(text).not.toContain("q1");
    expect(text).not.toContain("q2");
  });
});

describe("findTextRanges - matches across inline boundaries (R6c)", () => {
  it("does not join adjacent block text but treats the separator as whitespace", () => {
    const body = setBody(`<ul><li style="display:list-item">one</li><li style="display:list-item">two</li></ul>`);
    expect(findTextRanges(body, "onetwo")).toHaveLength(0);
    expect(findTextRanges(body, /\btwo\b/)).toHaveLength(1);
    expect(findTextRanges(body, /one\s+two/)).toHaveLength(1);
    expect(() => findTextRanges(body, /\n/)).not.toThrow();
    expect(findTextRanges(body, /\n/)).toHaveLength(0);
  });

  it("rejects block-crossing string matches without swallowing the next paragraph match", () => {
    const body = setBody(`<p style="display:block">ab</p><p style="display:block">abab</p>`);
    const ranges = findTextRanges(body, "aba");
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("aba");
    expect(ranges[0].startContainer).toBe(body.querySelectorAll("p")[1].firstChild);
    expect(findTextRanges(setBody(`<p style="display:block">one</p><p style="display:block">two</p>`), "\n")).toHaveLength(0);
  });

  it("keeps matches across inline text and br boundaries", () => {
    expect(findTextRanges(setBody(`<p>one<br>two</p>`), /\btwo\b/)).toHaveLength(1);
    expect(findTextRanges(setBody(`<p>foo<em>bar</em>baz</p>`), "foobarbaz")).toHaveLength(1);
  });

  it("finds a string match spanning two inline elements", () => {
    const body = setBody(`<p>foo<em>bar</em>baz</p>`);
    const ranges = findTextRanges(body, "obarb");
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("obarb");
    expect(ranges[0].startContainer).not.toBe(ranges[0].endContainer);
  });

  it("finds every non-overlapping occurrence of a string", () => {
    const body = setBody(`<p>ababab</p>`);
    const ranges = findTextRanges(body, "ab");
    expect(ranges).toHaveLength(3);
    expect(ranges.every((r) => rangeText(r) === "ab")).toBe(true);
  });

  it("matches a RegExp across an inline boundary", () => {
    const body = setBody(`<p>price is <b>42</b> dollars</p>`);
    const ranges = findTextRanges(body, /is\s+42/);
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("is 42");
  });

  it("treats a non-global RegExp as global without mutating the caller's pattern", () => {
    const body = setBody(`<p>x x x</p>`);
    const pattern = /x/;
    const ranges = findTextRanges(body, pattern);
    expect(ranges).toHaveLength(3);
    expect(pattern.lastIndex).toBe(0);
    expect(pattern.global).toBe(false);
  });

  it("honors the case-insensitive flag", () => {
    const body = setBody(`<p>Hello HELLO hello</p>`);
    const ranges = findTextRanges(body, /hello/gi);
    expect(ranges).toHaveLength(3);
  });

  it("is case-sensitive for string queries", () => {
    const body = setBody(`<p>Cat cat CAT</p>`);
    const ranges = findTextRanges(body, "cat");
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("cat");
  });

  it("does not loop forever on a zero-width RegExp", () => {
    const body = setBody(`<p>abc</p>`);
    const ranges = findTextRanges(body, /(?:)/g);
    expect(ranges).toEqual([]);
  });

  it("returns [] for an empty string query and for no match", () => {
    const body = setBody(`<p>abc</p>`);
    expect(findTextRanges(body, "")).toEqual([]);
    expect(findTextRanges(body, "zzz")).toEqual([]);
  });

  it("matches every occurrence even for a sticky (`y`) RegExp", () => {
    expect(findTextRanges(setBody(`<p>x_x_x</p>`), /x/y)).toHaveLength(3);
    expect(findTextRanges(setBody(`<p>aXbXc</p>`), /X/y)).toHaveLength(2);
    expect(findTextRanges(setBody(`<p>x_x_x</p>`), /x/g)).toHaveLength(3);
  });

  it("never matches text inside non-rendered subtrees (<script>/<style>)", () => {
    const body = setBody(`<style>.foo{}</style><p>foo</p><script>var foo=1</script>`);
    const ranges = findTextRanges(body, "foo");
    expect(ranges).toHaveLength(1);
    expect(rangeText(ranges[0])).toBe("foo");
  });
});

describe("mergeRectsByLine / computeAnchor / rangesToLineRects", () => {
  it("merges rects sharing a vertical centre into one line", () => {
    const merged = mergeRectsByLine([
      rect(10, 100, 40, 20),
      rect(55, 100, 30, 20),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].left).toBe(10);
    expect(merged[0].right).toBe(85);
  });

  it("keeps rects on different lines separate, sorted top-to-bottom", () => {
    const merged = mergeRectsByLine([
      rect(10, 140, 40, 20),
      rect(10, 100, 40, 20),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].top).toBe(100);
    expect(merged[1].top).toBe(140);
  });

  it("drops bbox artifacts taller than ~3x the median line height", () => {
    const merged = mergeRectsByLine([
      rect(10, 100, 40, 20),
      rect(10, 130, 40, 20),
      rect(10, 100, 40, 200),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.every((r) => r.height <= 20)).toBe(true);
  });

  it("does not merge same-line rects across a wide horizontal gap", () => {
    const merged = mergeRectsByLine([
      rect(10, 100, 40, 20),
      rect(400, 100, 40, 20),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("returns [] for empty input", () => {
    expect(mergeRectsByLine([])).toEqual([]);
  });

  it("computeAnchor derives top/left from the ranges' client rects", () => {
    const body = setBody(`<p>anchored</p>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("p")!);
    const fakeRects = [rect(30, 50, 100, 20)];
    vi.spyOn(range, "getClientRects").mockReturnValue(domRectList(fakeRects));
    const anchor = computeAnchor([range]);
    expect(anchor.top).toBe(50);
    expect(anchor.left).toBe(30);
  });

  it("computeAnchor returns {0,0} with nothing to measure", () => {
    expect(computeAnchor([])).toEqual({ top: 0, left: 0 });
  });

  it("computeAnchor ignores sub-pixel caret rects (same || filter as the line stage)", () => {
    const body = setBody(`<p>anchored</p>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("p")!);
    vi.spyOn(range, "getClientRects").mockReturnValue(
      domRectList([rect(20, 10, 0, 16), rect(30, 50, 100, 20)]),
    );
    const anchor = computeAnchor([range]);
    expect(anchor.top).toBe(50);
    expect(anchor.left).toBe(30);
  });

  it("rangesToLineRects gives side-by-side lines distinct seeds", () => {
    const body = setBody(`<p>two cells</p>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("p")!);
    vi.spyOn(range, "getClientRects").mockReturnValue(domRectList([rect(20, 100, 80, 20), rect(200, 100, 80, 20)]));

    const seeds = rangesToLineRects([range], undefined, 100).map((l) => l.seed);
    expect(seeds).toEqual([0, 1]);
  });

  it("rangesToLineRects emits stable seeds and isFirst/isLast flags", () => {
    const body = setBody(`<p>two lines</p>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("p")!);
    const fakeRects = [rect(20, 100, 80, 20), rect(20, 130, 60, 20)];
    vi.spyOn(range, "getClientRects").mockReturnValue(domRectList(fakeRects));

    const anchor = { top: 100, left: 20 };
    const lines = rangesToLineRects([range], anchor, 100);
    const linesNoAnchor = rangesToLineRects([range], undefined, 100);
    expect(lines).toEqual(linesNoAnchor);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ seed: 0, isFirst: true, isLast: false });
    expect(lines[1]).toMatchObject({ seed: 210, isFirst: false, isLast: true });
  });

  it("rangesToLineRects returns [] for empty ranges", () => {
    expect(rangesToLineRects([], { top: 0, left: 0 })).toEqual([]);
  });
});

describe("createReflowObserver - dispose removes all listeners", () => {
  let observed: Set<Element>;
  let roDisconnect: ReturnType<typeof vi.fn>;
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRaf: number;
  let cancelled: Set<number>;
  let addSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;
  let fontsResolve: () => void;
  let disposers: Array<() => void>;

  function makeReflow(targets: Element[], cb: () => void): () => void {
    const dispose = createReflowObserver(targets, cb);
    disposers.push(dispose);
    return dispose;
  }

  beforeEach(() => {
    observed = new Set();
    roDisconnect = vi.fn(() => observed.clear());
    rafCallbacks = new Map();
    cancelled = new Set();
    nextRaf = 1;
    disposers = [];

    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = (el: Element) => observed.add(el);
        unobserve = (el: Element) => observed.delete(el);
        disconnect = roDisconnect;
      },
    );
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRaf++;
      rafCallbacks.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      cancelled.add(id);
      rafCallbacks.delete(id);
    });

    const ready = new Promise<void>((resolve) => {
      fontsResolve = resolve;
    });
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready },
    });

    addSpy = vi.spyOn(window, "addEventListener");
    removeSpy = vi.spyOn(window, "removeEventListener");
  });

  function flushRaf() {
    const cbs = [...rafCallbacks.values()];
    rafCallbacks.clear();
    for (const cb of cbs) cb(0);
  }

  afterEach(() => {
    for (const dispose of disposers) dispose();
  });

  it("observes each target and adds a window resize listener", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    makeReflow([el], vi.fn());
    expect(observed.has(el)).toBe(true);
    expect(addSpy).toHaveBeenCalledWith("resize", expect.any(Function));
  });

  it("rAF-batches multiple sources into a single callback per frame", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const cb = vi.fn();
    makeReflow([el], cb);
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    expect(rafCallbacks.size).toBe(1);
    flushRaf();
    expect(cb).toHaveBeenCalledOnce();
  });

  it("dispose disconnects the observer, removes the listener, cancels rAF", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const cb = vi.fn();
    const dispose = makeReflow([el], cb);

    window.dispatchEvent(new Event("resize"));
    const pendingId = [...rafCallbacks.keys()][0];

    dispose();
    expect(roDisconnect).toHaveBeenCalledOnce();
    expect(removeSpy).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(cancelled.has(pendingId)).toBe(true);

    cb.mockClear();
    flushRaf();
    expect(cb).not.toHaveBeenCalled();
  });

  it("fires once when fonts become ready, but not after dispose", async () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const cb = vi.fn();
    const dispose = makeReflow([el], cb);

    dispose();
    fontsResolve();
    await Promise.resolve();
    await Promise.resolve();
    flushRaf();
    expect(cb).not.toHaveBeenCalled();
  });

  it("dispose is idempotent", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const dispose = makeReflow([el], vi.fn());
    dispose();
    expect(() => dispose()).not.toThrow();
    expect(roDisconnect).toHaveBeenCalledOnce();
  });
});

describe("createMutationWatcher - debounced and leak-free (R8)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces a burst of mutations into one callback", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const cb = vi.fn();
    createMutationWatcher(root, cb);

    root.appendChild(document.createElement("span"));
    root.appendChild(document.createElement("span"));
    await Promise.resolve();
    expect(cb).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60);
    expect(cb).toHaveBeenCalledOnce();
    expect(cb.mock.calls[0][0].length).toBeGreaterThan(0);
  });

  it("dispose disconnects the observer and cancels a pending flush", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const cb = vi.fn();
    const dispose = createMutationWatcher(root, cb);

    root.appendChild(document.createElement("span"));
    await Promise.resolve();
    dispose();
    vi.advanceTimersByTime(100);
    expect(cb).not.toHaveBeenCalled();

    root.appendChild(document.createElement("span"));
    await Promise.resolve();
    vi.advanceTimersByTime(100);
    expect(cb).not.toHaveBeenCalled();
  });

  it("dispose is idempotent", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const dispose = createMutationWatcher(root, vi.fn());
    dispose();
    expect(() => dispose()).not.toThrow();
  });
});

describe("highlightAll include and exclude", () => {
  it("does not measure text inside excluded subtrees", () => {
    document.body.innerHTML = `<div data-highlight>keep <span data-highlight-exclude>secret</span></div><div data-highlight-exclude><span data-highlight>also secret</span></div>`;
    const measured: string[] = [];
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      measured.push(this.toString());
      return domRectList([rect(0, 0, 10, 10)]);
    });
    const handle = highlightAll({ renderer: "css", animation: { draw: false } });
    expect(measured.some((text) => text.includes("secret"))).toBe(false);
    expect(measured).toContain("keep ");
    handle.remove();
  });
});

describe("line rect collection", () => {
  it("measures a single nested text run instead of its wrapper box", () => {
    const body = setBody(`<blockquote><p>wrapped text</p></blockquote>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("blockquote")!);
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      return domRectList([this.commonAncestorContainer instanceof Text ? rect(12, 20, 80, 18) : rect(0, 0, 600, 120)]);
    });
    expect(rangesToLineRects([range])).toMatchObject([{ left: 12, top: 20, width: 80, height: 18 }]);
  });

  it("keeps a tall heading line rather than rejecting it as a bbox artifact", () => {
    const body = setBody(`<p>small</p><h1>heading</h1><p>small</p>`);
    const range = document.createRange();
    range.selectNodeContents(body);
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue(domRectList([rect(0, 0, 30, 10), rect(0, 20, 80, 50), rect(0, 80, 30, 10)]));
    expect(rangesToLineRects([range])).toHaveLength(3);
  });

  it("omits hidden text, but retains display:contents text", () => {
    const body = setBody(`<p style="visibility:hidden">hidden</p><p><span style="display:contents">contents</span></p><p id="check">check</p>`);
    const hidden = document.createRange();
    hidden.selectNodeContents(body.querySelector("p")!);
    const check = body.querySelector("#check")!;
    check.checkVisibility = () => false;
    const checkRange = document.createRange();
    checkRange.selectNodeContents(check);
    const contentsRange = document.createRange();
    contentsRange.selectNodeContents(body.querySelector("[style*='contents']")!);
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue(domRectList([rect(0, 0, 30, 10)]));
    expect(rangesToLineRects([hidden])).toEqual([]);
    expect(rangesToLineRects([checkRange])).toEqual([]);
    expect(rangesToLineRects([contentsRange])).toHaveLength(1);
  });

  it("measures only visible text when the range has hidden text", () => {
    const body = setBody(`<p>seen <span style="visibility:hidden">hidden</span></p>`);
    const range = document.createRange();
    range.selectNodeContents(body.querySelector("p")!);
    const measured: string[] = [];
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      measured.push(this.toString());
      return domRectList([rect(0, 0, 10, 10)]);
    });
    rangesToLineRects([range]);
    expect(measured).toEqual(["seen "]);
  });

  it("does not match SVG title text", () => {
    const body = setBody(`<svg><title>Close</title></svg><p>Close</p>`);
    expect(findTextRanges(body, "Close")).toHaveLength(1);
  });

  it("only walks text intersecting the range within its scope", () => {
    const body = setBody(`<article><p>one</p><p>two</p><p>three</p><p>four</p><p>five</p></article>`);
    const article = body.querySelector("article")!;
    const range = document.createRange();
    range.setStart(article.children[1].firstChild!, 0);
    range.setEnd(article.children[3].firstChild!, article.children[3].textContent!.length);
    const measured: string[] = [];
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      measured.push(this.toString());
      return domRectList([rect(0, 0, 10, 10)]);
    });
    rangesToLineRects([range], undefined, 0, { scope: article });
    expect(measured).toEqual(["two", "three", "four"]);
  });
});

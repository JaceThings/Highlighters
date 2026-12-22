import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode } from "react";
import { useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { mergeOptions, resolveOptions, type HighlightOptions, type MarkHandle, type Target } from "@highlighters/core";
import {
  HighlightRuntimeProvider,
  useHighlight,
  type HighlightRuntime,
} from "../src/use-highlight.js";
import { Highlight } from "../src/highlight.js";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const handleSpies = {
  show: vi.fn(),
  hide: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  isShowing: vi.fn(() => true),
};

const highlightSpy = vi.fn<HighlightRuntime["highlight"]>(
  (): MarkHandle => ({ ...handleSpies, tier: "css" }),
);

const testRuntime: HighlightRuntime = { highlight: highlightSpy };

function tagNameOf(target: Target): string | null {
  return target instanceof Element ? target.tagName : null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  highlightSpy.mockClear();
  for (const spy of Object.values(handleSpies)) spy.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(element: React.ReactElement): void {
  act(() =>
    root.render(<HighlightRuntimeProvider value={testRuntime}>{element}</HighlightRuntimeProvider>),
  );
}

describe("useHighlight", () => {
  it("calls core highlight() once on mount with the target element and options", () => {
    function Probe(): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, { preset: "mild" });
      return <p ref={ref}>Highlight me</p>;
    }

    render(<Probe />);
    expect(highlightSpy).toHaveBeenCalledTimes(1);
    const [target, options] = highlightSpy.mock.calls[0];
    expect(tagNameOf(target)).toBe("P");
    expect(options).toEqual({ preset: "mild" });
  });

  it("removes the mark via handle.remove() on unmount", () => {
    function Probe(): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return <p ref={ref}>text</p>;
    }

    render(<Probe />);
    expect(handleSpies.remove).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(handleSpies.remove).toHaveBeenCalledTimes(1);
    container = document.createElement("div");
    root = createRoot(container);
  });

  it("delegates option changes to handle.update() without re-creating the mark", () => {
    function Probe({ opacity }: { opacity: number }): React.ReactElement {
      const ref = useRef<HTMLSpanElement>(null);
      useHighlight(ref, { opacity });
      return <span ref={ref}>text</span>;
    }

    render(<Probe opacity={0.5} />);
    expect(highlightSpy).toHaveBeenCalledTimes(1);
    handleSpies.update.mockClear();

    render(<Probe opacity={0.9} />);
    expect(highlightSpy).toHaveBeenCalledTimes(1);
    expect(handleSpies.update).toHaveBeenCalled();
    expect(handleSpies.update).toHaveBeenLastCalledWith({ opacity: 0.9 });
  });

  it("recovers a deferred target - a bare ref populated after mount still highlights", () => {
    function Probe({ show }: { show: boolean }): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return show ? <p ref={ref}>text</p> : <span>placeholder</span>;
    }

    render(<Probe show={false} />);
    expect(highlightSpy).not.toHaveBeenCalled();
    render(<Probe show />);
    expect(highlightSpy).toHaveBeenCalledTimes(1);
    const [target] = highlightSpy.mock.calls[0];
    expect(tagNameOf(target)).toBe("P");
  });

  it("follows a ref when its target element is replaced", () => {
    function Probe({ k }: { k: string }): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return <p key={k} ref={ref}>text</p>;
    }
    render(<Probe k="a" />);
    const first = highlightSpy.mock.calls[0][0];
    render(<Probe k="b" />);
    expect(highlightSpy).toHaveBeenCalledTimes(2);
    expect(handleSpies.remove).toHaveBeenCalledTimes(1);
    expect(highlightSpy.mock.calls[1][0]).not.toBe(first);
  });

  it("removes the mark when a ref target is unmounted", () => {
    function Probe({ show }: { show: boolean }): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return show ? <p ref={ref}>text</p> : <span>placeholder</span>;
    }
    render(<Probe show />);
    render(<Probe show={false} />);
    expect(handleSpies.remove).toHaveBeenCalledTimes(1);
    expect(highlightSpy).toHaveBeenCalledTimes(1);
  });

  it("clears options removed between renders", () => {
    const firstOptions: HighlightOptions = { opacity: 0.9, tip: { angle: 10 }, markType: "underline" };
    function Probe({ options }: { options: HighlightOptions }): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, options);
      return <p ref={ref}>text</p>;
    }
    render(<Probe options={firstOptions} />);
    render(<Probe options={{}} />);
    expect(handleSpies.update).toHaveBeenCalledTimes(1);
    expect(resolveOptions(mergeOptions(firstOptions, handleSpies.update.mock.calls[0][0] as HighlightOptions))).toEqual(resolveOptions({}));
  });

  it("does not update on first mount", () => {
    function Probe(): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return <p ref={ref}>text</p>;
    }
    render(<Probe />);
    expect(handleSpies.update).not.toHaveBeenCalled();
  });

  it("keeps one mark mounted in StrictMode", () => {
    function Probe(): React.ReactElement {
      const ref = useRef<HTMLParagraphElement>(null);
      useHighlight(ref, {});
      return <p ref={ref}>text</p>;
    }
    act(() => root.render(<StrictMode><HighlightRuntimeProvider value={testRuntime}><Probe /></HighlightRuntimeProvider></StrictMode>));
    expect(highlightSpy.mock.calls.length - handleSpies.remove.mock.calls.length).toBe(1);
  });
});

describe("<Highlight>", () => {
  it("renders the requested element with its children and highlights it", () => {
    render(
      <Highlight as="p" options={{ preset: "wet" }}>
        Marked text
      </Highlight>,
    );
    const el = container.querySelector("p");
    expect(el).not.toBeNull();
    expect(el!.textContent).toBe("Marked text");
    expect(highlightSpy).toHaveBeenCalledTimes(1);
  });

  it("defaults to a span and forwards arbitrary props", () => {
    render(
      <Highlight className="custom" data-test="x">
        inline
      </Highlight>,
    );
    const el = container.querySelector("span");
    expect(el).not.toBeNull();
    expect(el!.className).toBe("custom");
    expect(el!.getAttribute("data-test")).toBe("x");
  });

  it("re-creates the mark on an `as` element swap (and removes the old one)", () => {
    render(<Highlight as="span">x</Highlight>);
    expect(container.querySelector("span")).not.toBeNull();
    expect(highlightSpy).toHaveBeenCalledTimes(1);

    render(<Highlight as="p">x</Highlight>);
    expect(container.querySelector("p")).not.toBeNull();
    expect(container.querySelector("span")).toBeNull();
    expect(handleSpies.remove).toHaveBeenCalled();
    expect(highlightSpy).toHaveBeenCalledTimes(2);
  });
});

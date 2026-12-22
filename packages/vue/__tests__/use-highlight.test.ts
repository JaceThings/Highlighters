import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createApp, h, ref, nextTick, KeepAlive, type App, type VNode } from "vue";
import { useHighlight } from "../src/use-highlight.js";
import { Highlight } from "../src/highlight.js";
import { mergeOptions, resolveOptions, type HighlightOptions, type MarkHandle, type RendererTier } from "@highlighters/core";

const RENDERER_TIERS: readonly RendererTier[] = ["svg", "css", "highlight-api"];

let container: HTMLDivElement;
const apps: App[] = [];

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  while (apps.length > 0) apps.pop()?.unmount();
  container.remove();
});

function mount(render: () => VNode): App {
  const app = createApp({ render });
  app.mount(container);
  apps.push(app);
  return app;
}

describe("useHighlight composable", () => {
  it("removes and restores marks when a kept-alive component is deactivated", async () => {
    const shown = ref(true);
    let getHandle: (() => MarkHandle | null) | null = null;
    mount(() => h(KeepAlive, null, { default: () => shown.value ? h({ setup() {
      const el = ref<HTMLElement | null>(null);
      getHandle = useHighlight(el, { renderer: "css" });
      return () => h("p", { ref: el }, "kept alive");
    } }) : h("span", "other") }));
    await nextTick();
    expect(document.querySelectorAll("[data-highlighters-overlay]")).toHaveLength(1);
    expect(getHandle!()).not.toBeNull();
    shown.value = false;
    await nextTick();
    expect(getHandle!()).toBeNull();
    expect(document.querySelectorAll("[data-highlighters-overlay]")).toHaveLength(0);
    shown.value = true;
    await nextTick();
    expect(getHandle!()).not.toBeNull();
    expect(document.querySelectorAll("[data-highlighters-overlay]")).toHaveLength(1);
  });

  it("creates a mark handle once mounted", async () => {
    let getHandle: (() => MarkHandle | null) | null = null;

    mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          getHandle = useHighlight(el, { preset: "mild" });
          return () => h("p", { ref: el }, "Highlight me");
        },
      }),
    );

    await nextTick();
    expect(getHandle).not.toBeNull();
    const handle = getHandle!();
    expect(handle).not.toBeNull();
    expect(RENDERER_TIERS).toContain(handle!.tier);
    expect(handle!.remove).toBeInstanceOf(Function);
  });

  it("removes the mark on unmount", async () => {
    let getHandle: (() => MarkHandle | null) | null = null;

    const app = mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          getHandle = useHighlight(el, { preset: "wet" });
          return () => h("p", { ref: el }, "text");
        },
      }),
    );

    await nextTick();
    expect(getHandle!()).not.toBeNull();
    app.unmount();
    apps.pop();
    expect(getHandle!()).toBeNull();
  });

  it("creates only one mark on mount", async () => {
    const addEventListener = vi.spyOn(window, "addEventListener");
    mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          useHighlight(el, {});
          return () => h("p", { ref: el }, "text");
        },
      }),
    );
    await nextTick();
    expect(addEventListener.mock.calls.filter(([name]) => name === "resize")).toHaveLength(1);
    addEventListener.mockRestore();
  });

  it("marks a raw button element with a value property", async () => {
    const button = document.createElement("button");
    button.textContent = "text";
    let getHandle: (() => MarkHandle | null) | null = null;
    mount(() =>
      h({
        setup() {
          getHandle = useHighlight(button, {});
          return () => h("span", "host");
        },
      }),
    );
    await nextTick();
    expect(getHandle!()!.isShowing()).toBe(true);
  });

  it("clears removed options", async () => {
    const firstOptions: HighlightOptions = { opacity: 0.9, tip: { angle: 10 } };
    const updates: HighlightOptions[] = [];
    let getHandle: (() => MarkHandle | null) | null = null;
    const options = ref<HighlightOptions>(firstOptions);
    mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          getHandle = useHighlight(el, options);
          return () => h("span", { ref: el }, "text");
        },
      }),
    );
    await nextTick();
    const handle = getHandle!()!;
    const original = handle.update.bind(handle);
    handle.update = (next) => {
      updates.push(next ?? {});
      original(next);
    };
    options.value = {};
    await nextTick();
    expect(resolveOptions(mergeOptions(firstOptions, updates.at(-1)!))).toEqual(resolveOptions({}));
  });

  it("clears options removed by in-place mutation", async () => {
    const firstOptions: HighlightOptions = { opacity: 0.9 };
    const updates: HighlightOptions[] = [];
    let getHandle: (() => MarkHandle | null) | null = null;
    const options = ref<HighlightOptions>({ ...firstOptions });
    mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          getHandle = useHighlight(el, options);
          return () => h("span", { ref: el }, "text");
        },
      }),
    );
    await nextTick();
    const handle = getHandle!()!;
    const original = handle.update.bind(handle);
    handle.update = (next) => {
      updates.push(next ?? {});
      original(next);
    };
    delete options.value.opacity;
    await nextTick();
    await nextTick();
    expect(resolveOptions(mergeOptions(firstOptions, updates.at(-1)!))).toEqual(resolveOptions({}));
  });

  it("delegates option changes to handle.update()", async () => {
    const updates: Partial<HighlightOptions>[] = [];
    const wrapped = new WeakSet<MarkHandle>();
    const opacity = ref(0.5);

    mount(() =>
      h({
        setup() {
          const el = ref<HTMLElement | null>(null);
          const options = ref<{ opacity: number }>({ opacity: opacity.value });
          const getHandle = useHighlight(el, options);
          return () => {
            const handle = getHandle();
            if (handle && !wrapped.has(handle)) {
              const original = handle.update.bind(handle);
              handle.update = (opts) => {
                updates.push(opts);
                original(opts);
              };
              wrapped.add(handle);
            }
            options.value = { opacity: opacity.value };
            return h("span", { ref: el }, "text");
          };
        },
      }),
    );

    await nextTick();
    opacity.value = 0.9;
    await nextTick();
    await nextTick();
    expect(updates.length).toBeGreaterThan(0);
  });
});

describe("<Highlight> component", () => {
  it("renders the requested element with its slot content", async () => {
    mount(() => h(Highlight, { as: "p", options: { preset: "wet" } }, () => "Marked text"));
    await nextTick();
    const el = container.querySelector("p");
    expect(el).not.toBeNull();
    expect(el!.textContent).toBe("Marked text");
  });

  it("defaults to a span", async () => {
    mount(() => h(Highlight, {}, () => "inline"));
    await nextTick();
    expect(container.querySelector("span")).not.toBeNull();
  });
});

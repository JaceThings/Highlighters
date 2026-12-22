import type {
  Disconnect,
  HighlightOptions,
  MarkHandle,
  RenderContext,
  Renderer,
  RendererTier,
  ResolvedOptions,
} from "../types.js";
import { mergeOptions, resolveOptions } from "../config/merge.js";
import { teardownContainer } from "./renderer.js";

export interface MarkHandleInit {
  options: ResolvedOptions;
  renderer: Renderer;
  container: HTMLElement;
  reflow: Disconnect;
  cleanup?: Disconnect[];
  replay?: () => void;
  retarget?: (lines: RenderContext["lines"], animation: ResolvedOptions["animation"]) => void;
  userOptions?: HighlightOptions;
  rebuild: (options: ResolvedOptions) => RenderContext;
}

export function createMarkHandle(init: MarkHandleInit): MarkHandle {
  const { container, reflow, rebuild, replay, retarget } = init;
  const cleanups = init.cleanup ? [...init.cleanup] : [];
  let userOptions: HighlightOptions = { ...init.userOptions };
  let resolved = init.options;
  let showing = true;
  let removed = false;
  const setVisible = (visible: boolean): void => {
    if (init.renderer.setVisible) init.renderer.setVisible(visible);
    else container.style.visibility = visible ? "" : "hidden";
  };

  return {
    get tier(): RendererTier {
      return init.renderer.tier;
    },

    show(): void {
      if (removed) return;
      showing = true;
      setVisible(true);
      replay?.();
    },

    hide(): void {
      if (removed) return;
      showing = false;
      setVisible(false);
    },

    isShowing(): boolean {
      return showing && !removed;
    },

    update(opts: Partial<HighlightOptions>): void {
      if (removed) return;
      userOptions = mergeOptions(userOptions, opts);
      resolved = resolveOptions(userOptions);
      const ctx = rebuild(resolved);
      init.renderer.update(ctx);
      if (!showing) setVisible(false);
      retarget?.(ctx.lines, resolved.animation);
    },

    remove(): void {
      if (removed) return;
      removed = true;
      showing = false;
      reflow();
      for (const dispose of cleanups) {
        try {
          dispose();
        } catch {
        }
      }
      cleanups.length = 0;
      init.renderer.unmount();
      teardownContainer(container);
    },
  };
}

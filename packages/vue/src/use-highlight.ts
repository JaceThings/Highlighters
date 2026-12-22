import {
  watch,
  onMounted,
  onBeforeUnmount,
  onDeactivated,
  onActivated,
  unref,
  isRef,
  type Ref,
  type MaybeRef,
} from "vue";
import { highlight, mergeOptions } from "@highlighters/core";
import type { HighlightOptions, MarkHandle, Target } from "@highlighters/core";
import { clearedOptions } from "./cleared-options.js";

export type HighlightTarget = Ref<Element | null> | Target;

function resolveTarget(target: HighlightTarget): Target | null {
  return isRef(target) ? target.value : target;
}

export function useHighlight(
  target: HighlightTarget,
  options?: MaybeRef<HighlightOptions | undefined>,
): () => MarkHandle | null {
  let handle: MarkHandle | null = null;
  let marked: Target | null = null;
  let cleared: HighlightOptions = {};

  function setup(): void {
    const resolved = resolveTarget(target);
    if (handle && resolved === marked) return;
    cleanup();
    if (resolved == null) return;
    const current = unref(options);
    marked = resolved;
    handle = highlight(resolved, current);
    cleared = clearedOptions(current);
  }

  function sync(): void {
    if (!handle) {
      setup();
      return;
    }
    const next = unref(options);
    handle.update(mergeOptions(cleared, next ?? {}));
    cleared = clearedOptions(next);
  }

  function cleanup(): void {
    handle?.remove();
    handle = null;
    marked = null;
  }

  watch(() => resolveTarget(target), setup);
  if (options !== undefined) {
    watch(() => unref(options), sync, { deep: true });
  }

  onMounted(setup);
  onDeactivated(cleanup);
  onActivated(setup);
  onBeforeUnmount(cleanup);

  return () => handle;
}

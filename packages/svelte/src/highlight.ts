import { highlight as coreHighlight, mergeOptions } from "@highlighters/core";
import type { HighlightOptions, MarkHandle } from "@highlighters/core";
import { clearedOptions } from "./cleared-options.js";

export interface HighlightAction {
  update: (options?: HighlightOptions) => void;
  destroy: () => void;
}

export function highlight(node: Element, options?: HighlightOptions): HighlightAction {
  const handle: MarkHandle = coreHighlight(node, options);
  let cleared = clearedOptions(options);

  return {
    update(next?: HighlightOptions): void {
      handle.update(mergeOptions(cleared, next ?? {}));
      cleared = clearedOptions(next);
    },
    destroy(): void {
      handle.remove();
    },
  };
}

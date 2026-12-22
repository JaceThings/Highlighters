import { createContext, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { highlight, mergeOptions } from "@highlighters/core";
import type { HighlightOptions, MarkHandle, Target } from "@highlighters/core";
import { clearedOptions } from "./cleared-options.js";

const useIsoLayoutEffect = "window" in globalThis ? useLayoutEffect : useEffect;

export type HighlightTarget = React.RefObject<Element | null> | Target | null;

export interface HighlightRuntime {
  highlight(target: Target, options?: HighlightOptions, host?: HTMLElement | null): MarkHandle;
}

const HighlightRuntimeContext = createContext<HighlightRuntime>({ highlight });

export const HighlightRuntimeProvider = HighlightRuntimeContext.Provider;

function isRefObject(target: HighlightTarget): target is React.RefObject<Element | null> {
  const boxed = Object(target);
  return boxed === target && "current" in boxed;
}

function resolveTarget(target: HighlightTarget): Target | null {
  if (target == null) return null;
  return isRefObject(target) ? target.current : target;
}

export function useHighlight(
  target: HighlightTarget,
  options?: HighlightOptions,
  host?: HTMLElement | null,
): React.RefObject<MarkHandle | null> {
  const runtime = useContext(HighlightRuntimeContext);
  const handleRef = useRef<MarkHandle | null>(null);

  const appliedRef = useRef<{
    target: Target | null;
    host: HTMLElement | null | undefined;
    key: string;
    cleared: HighlightOptions;
  } | null>(null);
  const optionsKey = JSON.stringify(options ?? null);

  useIsoLayoutEffect(() => {
    const resolved = resolveTarget(target);
    const applied = appliedRef.current;
    const handle = handleRef.current;
    if (handle && applied && applied.target === resolved && applied.host === host) {
      if (applied.key === optionsKey) return;
      handle.update(mergeOptions(applied.cleared, options ?? {}));
    } else {
      handle?.remove();
      handleRef.current = resolved == null ? null : runtime.highlight(resolved, options, host ?? undefined);
    }
    appliedRef.current = { target: resolved, host, key: optionsKey, cleared: clearedOptions(options) };
  });

  useIsoLayoutEffect(
    () => () => {
      handleRef.current?.remove();
      handleRef.current = null;
    },
    [],
  );

  return handleRef;
}

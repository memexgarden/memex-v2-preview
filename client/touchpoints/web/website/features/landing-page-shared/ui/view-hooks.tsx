import { useEffect, type RefObject } from "react";

import { useLogic } from "@/features/core/logic/use-logic";
import { InViewLogic } from "./in-view-logic";

type UseInViewOptions = {
  root?: RefObject<Element | null> | Element | Document | null;
  margin?: string;
  amount?: "some" | "all" | number;
  once?: boolean;
  initial?: boolean;
};

function resolveElementRef(
  value?: RefObject<Element | null> | Element | Document | null,
): Element | Document | null {
  if (!value) {
    return null;
  }

  return "current" in value ? value.current : value;
}

export function useInView(
  ref: RefObject<Element | null>,
  options: UseInViewOptions = {},
): boolean {
  const logicInputs = {
    initial: Boolean(options.initial),
  };
  const { logic, state } = useLogic({
    LogicClass: InViewLogic,
    deps: {},
    initialInputs: logicInputs,
  });

  // Effect: IntersectionObserver that keeps the in-view flag in step with the element's visibility.
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }

    const threshold =
      options.amount === "all"
        ? 1
        : typeof options.amount === "number"
          ? options.amount
          : 0;
    const root = resolveElementRef(options.root);
    const observer = new IntersectionObserver(
      ([entry]) => {
        const nextIsInView = entry?.isIntersecting === true;
        logic.setInView(nextIsInView);

        if (nextIsInView && options.once) {
          observer.disconnect();
        }
      },
      {
        root: root instanceof Document ? root.documentElement : (root ?? null),
        rootMargin: options.margin,
        threshold,
      },
    );

    observer.observe(element);

    return () => observer.disconnect();
  }, [options.amount, options.margin, options.once, options.root, ref, logic]);

  return state.isInView;
}

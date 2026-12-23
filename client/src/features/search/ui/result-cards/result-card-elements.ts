import { createElementRef } from "./shell-event-types";
import type { ResultCardCore } from "./result-card-core";

export type ResultCardElementsContext = Pick<
  ResultCardCore,
  "getState" | "setState"
>;

/** The DOM elements of a result card that its other parts measure and anchor to. */
export function createResultCardElements(ctx: ResultCardElementsContext) {
  const tagButtonRef = createElementRef<HTMLButtonElement>();
  const actionMenuTriggerRef = createElementRef<HTMLElement>();
  const unsortedPillRef = createElementRef<HTMLElement>();
  const firstTagPillRef = createElementRef<HTMLElement>();
  const cardRef = createElementRef<HTMLDivElement>();
  const contentRef = createElementRef<HTMLDivElement>();
  const textContentRef = createElementRef<HTMLDivElement>();
  const textBodyRef = createElementRef<HTMLDivElement>();

  const setTagButtonElement = (element: HTMLButtonElement | null) => {
    tagButtonRef.current = element;
  };

  /** Render follows the trigger only while the menu is open. */
  const setActionMenuTriggerElement = (element: HTMLElement | null) => {
    actionMenuTriggerRef.current = element;
    if (ctx.getState().isActionMenuOpen) {
      ctx.setState({ actionMenuTriggerElement: element });
    }
  };

  const setUnsortedPillElement = (element: HTMLElement | null) => {
    unsortedPillRef.current = element;
  };

  const setFirstTagPillElement = (element: HTMLElement | null) => {
    firstTagPillRef.current = element;
  };

  const setContentElement = (element: HTMLDivElement | null) => {
    contentRef.current = element;
  };

  const setTextContentElement = (element: HTMLDivElement | null) => {
    textContentRef.current = element;
  };

  const setTextBodyElement = (element: HTMLDivElement | null) => {
    textBodyRef.current = element;
  };

  return {
    tagButtonRef,
    actionMenuTriggerRef,
    unsortedPillRef,
    firstTagPillRef,
    cardRef,
    contentRef,
    textContentRef,
    textBodyRef,
    setTagButtonElement,
    setActionMenuTriggerElement,
    setUnsortedPillElement,
    setFirstTagPillElement,
    setContentElement,
    setTextContentElement,
    setTextBodyElement,
  };
}

export type ResultCardElements = ReturnType<typeof createResultCardElements>;

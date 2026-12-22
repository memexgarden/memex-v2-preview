import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import type {
  PromptTemplateDragSession,
  PromptTemplatesState,
} from "./prompt-templates-logic-types";

type DragLayout = NonNullable<PromptTemplatesState["dragLayout"]>;

export interface PromptTemplateDragStart {
  templateId: string;
  event: {
    clientY: number;
    preventDefault: () => void;
    stopPropagation: () => void;
  };
  visibleTemplates: PromptTemplate[];
}

/** Reads the rows of the list at the start of a drag. */
export function measureTemplateDrag(params: {
  listElement: HTMLElement;
  templateId: string;
  visibleTemplates: PromptTemplate[];
  startY: number;
}): { session: PromptTemplateDragSession; layout: DragLayout } | null {
  const { listElement, templateId, startY } = params;
  const visibleTemplateIds = new Set(
    params.visibleTemplates.map(({ id }) => id),
  );
  const rows = Array.from(
    listElement.querySelectorAll<HTMLElement>("[data-template-id]"),
  ).flatMap((rowElement) => {
    const id = rowElement.dataset.templateId;
    if (!id || !visibleTemplateIds.has(id)) return [];
    const rect = rowElement.getBoundingClientRect();
    return [
      {
        id,
        centerY: rect.top + rect.height / 2,
        height: rect.height,
      },
    ];
  });
  const originalIndex = rows.findIndex((row) => row.id === templateId);
  const draggedRow = rows[originalIndex];
  if (!draggedRow) return null;
  const rowGap = Number.parseFloat(window.getComputedStyle(listElement).rowGap);
  return {
    session: {
      templateId,
      startY,
      originalIndex,
      targetIndex: originalIndex,
      rows,
    },
    layout: {
      ids: rows.map((row) => row.id),
      originalIndex,
      rowDisplacement:
        draggedRow.height + (Number.isFinite(rowGap) ? rowGap : 0),
    },
  };
}

function getDragTargetIndex(
  session: Pick<PromptTemplateDragSession, "rows" | "templateId">,
  clientY: number,
): number {
  const nextTargetIndex = session.rows.filter(
    (row) => row.id !== session.templateId && clientY > row.centerY,
  ).length;
  return Math.max(0, Math.min(session.rows.length - 1, nextTargetIndex));
}

/** How far a row that is not dragged moves to make room. */
function getDisplacedRowOffset(params: {
  templateId: string;
  layout: DragLayout;
  targetIndex: number;
}): number {
  const { templateId, targetIndex } = params;
  const { ids, originalIndex, rowDisplacement } = params.layout;
  const index = ids.indexOf(templateId);
  if (index === -1) return 0;
  if (
    originalIndex < targetIndex &&
    index > originalIndex &&
    index <= targetIndex
  ) {
    return -rowDisplacement;
  }
  if (
    originalIndex > targetIndex &&
    index >= targetIndex &&
    index < originalIndex
  ) {
    return rowDisplacement;
  }
  return 0;
}

/** How far a row is from its place in the list during a drag. */
export function getTemplateRowOffset(
  templateId: string,
  state: Readonly<
    Pick<
      PromptTemplatesState,
      | "dragActiveOffset"
      | "dragLayout"
      | "dragTargetIndex"
      | "draggingTemplateId"
    >
  >,
): number {
  if (!state.dragLayout || state.dragTargetIndex == null) return 0;
  return templateId === state.draggingTemplateId
    ? state.dragActiveOffset
    : getDisplacedRowOffset({
        templateId,
        layout: state.dragLayout,
        targetIndex: state.dragTargetIndex,
      });
}

/** The dragged template and the template at the place where it goes. */
export interface PromptTemplateDrop {
  templateId: string;
  targetId: string | undefined;
}

/**
 * Follows the pointer until it is released, or until the returned function
 * stops it. `onEnd` gets null when the template stays at its place.
 */
export function followTemplateDrag(params: {
  session: PromptTemplateDragSession;
  getTargetIndex: () => number | null;
  applyPatch: (
    patch: Partial<
      Pick<PromptTemplatesState, "dragActiveOffset" | "dragTargetIndex">
    >,
  ) => void;
  onEnd: (drop: PromptTemplateDrop | null) => void;
}): () => void {
  const { session } = params;
  const handlePointerMove = (event: PointerEvent) => {
    if (event.cancelable) event.preventDefault();
    const targetIndex = getDragTargetIndex(session, event.clientY);
    session.targetIndex = targetIndex;
    params.applyPatch({
      dragActiveOffset: event.clientY - session.startY,
      ...(params.getTargetIndex() === targetIndex
        ? {}
        : { dragTargetIndex: targetIndex }),
    });
  };
  const finish = (shouldCommit: boolean) => {
    stop();
    params.onEnd(
      shouldCommit && session.targetIndex !== session.originalIndex
        ? {
            templateId: session.templateId,
            targetId: session.rows[session.targetIndex]?.id,
          }
        : null,
    );
  };
  const handlePointerUp = () => finish(true);
  const handlePointerCancel = () => finish(false);
  const stop = () => {
    window.removeEventListener("pointermove", handlePointerMove);
    window.removeEventListener("pointerup", handlePointerUp);
    window.removeEventListener("pointercancel", handlePointerCancel);
  };
  window.addEventListener("pointermove", handlePointerMove);
  window.addEventListener("pointerup", handlePointerUp, { once: true });
  window.addEventListener("pointercancel", handlePointerCancel, {
    once: true,
  });
  return stop;
}

/** Calls back at a press outside the element, while the element is mounted. */
export function listenForPointerDownOutside(
  getElement: () => HTMLElement | null,
  onPointerDownOutside: () => void,
): () => void {
  const handlePointerDown = (event: PointerEvent) => {
    const element = getElement();
    const target = event.target;
    if (
      element == null ||
      !(target instanceof Node) ||
      element.contains(target)
    )
      return;
    onPointerDownOutside();
  };
  document.addEventListener("pointerdown", handlePointerDown);
  return () => document.removeEventListener("pointerdown", handlePointerDown);
}

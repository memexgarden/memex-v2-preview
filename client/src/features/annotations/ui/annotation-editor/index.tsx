import { forwardRef, useContext, type ReactNode } from "react";
import type { MemexEditorProps, MemexEditorRef } from "@/features/editor/types";
import {
  MemexEditor,
  MemexEditorWithRuntime,
} from "@/features/core/live/ui/ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { UnifiedComposer } from "@/features/core/ui/components/shared-composer/composer";
import { AnnotationEditorLogic } from "./logic";
import { AnnotationEditorReferenceSearchContext } from "./reference-search-context";

export interface AnnotationEditorProps extends Omit<
  MemexEditorProps,
  "context" | "onReferenceSearchStateChange"
> {
  runtime?: ExtUIContextType | null;
  composerFooter?: ReactNode;
}

export const AnnotationEditor = forwardRef<
  MemexEditorRef,
  AnnotationEditorProps
>(({ runtime, composerFooter, ...props }, ref) => {
  const onReferenceSearchStateChange = useContext(
    AnnotationEditorReferenceSearchContext,
  );
  const { logic } = useLogic({
    LogicClass: AnnotationEditorLogic,
    deps: {},
  });
  const editorProps: MemexEditorProps = logic.getEditorProps(
    props,
    onReferenceSearchStateChange,
  );

  const editor =
    runtime != null ? (
      <MemexEditorWithRuntime {...editorProps} ref={ref} runtime={runtime} />
    ) : (
      <MemexEditor {...editorProps} ref={ref} />
    );

  return props.editable === false ? (
    editor
  ) : (
    <UnifiedComposer mode="note-composer" footerOverride={composerFooter}>
      {editor}
    </UnifiedComposer>
  );
});

AnnotationEditor.displayName = "AnnotationEditor";

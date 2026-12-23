import { Logic } from "@app/common/features/core/logic/logic";
import type { MemexEditorProps } from "@/features/editor/types";
import type { AnnotationEditorReferenceSearchProviderProps } from "../../types";

export type AnnotationEditorLogicDependencies = Record<string, never>;
export type AnnotationEditorLogicState = Record<string, never>;

export class AnnotationEditorLogic extends Logic<
  AnnotationEditorLogicDependencies,
  AnnotationEditorLogicState
> {
  constructor(deps: AnnotationEditorLogicDependencies) {
    super({
      deps,
      initialState: {},
    });
  }

  getEditorProps(
    props: Omit<MemexEditorProps, "context" | "onReferenceSearchStateChange">,
    onReferenceSearchStateChange:
      | AnnotationEditorReferenceSearchProviderProps["onReferenceSearchStateChange"]
      | undefined,
  ): MemexEditorProps {
    return {
      ...props,
      context: "notes",
      onReferenceSearchStateChange,
    };
  }
}

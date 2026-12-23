import { createContext } from "react";
import type { AnnotationEditorReferenceSearchProviderProps } from "../../types";

export const AnnotationEditorReferenceSearchContext = createContext<
  | AnnotationEditorReferenceSearchProviderProps["onReferenceSearchStateChange"]
  | undefined
>(undefined);

/** Gives the annotation editors below it the handler of their reference search. */
export const AnnotationEditorReferenceSearchProvider = ({
  children,
  onReferenceSearchStateChange,
}: AnnotationEditorReferenceSearchProviderProps) => (
  <AnnotationEditorReferenceSearchContext.Provider
    value={onReferenceSearchStateChange}
  >
    {children}
  </AnnotationEditorReferenceSearchContext.Provider>
);

import type { ReaderSidebarContent } from "../types";
import type { ReaderSidebarLogicState } from "../ui/reader-sidebar-types";
import { getReaderContentKey } from "./reader-content-key";

/** Whether new reader content replaces what the panel shows. */
export function shouldResetReaderContent({
  content,
  contentKey,
  previous,
  previousKey,
}: {
  content: ReaderSidebarContent | null;
  contentKey: string | null;
  previous: ReaderSidebarContent | null;
  previousKey: string | null;
}): boolean {
  return (
    contentKey !== previousKey ||
    (content?.type === "text" &&
      previous?.type === "text" &&
      (content.text !== previous.text ||
        content.title !== previous.title ||
        content.sourceUrl !== previous.sourceUrl))
  );
}

/** The panel state for new content: nothing loaded, searched or copied yet. */
export function getReaderContentResetState(
  content: ReaderSidebarContent | null,
  contentKey: string | null,
): Omit<ReaderSidebarLogicState, "addReferencesState" | "addReferencesError"> {
  return {
    content,
    contentKey,
    transcript: null,
    showTranscript: "pristine",
    searchTerm: "",
    videoTime: 0,
    copyState: "pristine",
    copyError: null,
    error: null,
    noCaptions: null,
    generateTranscriptState: "pristine",
    generateTranscriptError: null,
    transcription: null,
  };
}

export function createReaderSidebarInitialState(
  content: ReaderSidebarContent | null,
): ReaderSidebarLogicState {
  return {
    ...getReaderContentResetState(content, getReaderContentKey(content)),
    addReferencesState: "pristine",
    addReferencesError: null,
  };
}

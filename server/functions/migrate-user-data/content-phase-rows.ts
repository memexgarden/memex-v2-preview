export type ContentPhaseRows = {
  contentRows: Record<string, unknown>[];
  libraryRows: Record<string, unknown>[];
  relationRows: { user_library_id: string; tag_id: string }[];
  tagIdsForValidation: string[];
  handledLegacyInlineImageIds: Set<string>;
};

export function createContentPhaseRows(): ContentPhaseRows {
  return {
    contentRows: [],
    libraryRows: [],
    relationRows: [],
    tagIdsForValidation: [],
    handledLegacyInlineImageIds: new Set<string>(),
  };
}

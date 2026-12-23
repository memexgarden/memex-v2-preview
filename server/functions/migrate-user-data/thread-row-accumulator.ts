export type ThreadReferenceRow = {
  source_library_id: string;
  target_library_id: string;
  debug_thread_id: string;
};

export type ThreadRowAccumulator = {
  unsavedContentRows: Record<string, unknown>[];
  unsavedLibraryRows: Record<string, unknown>[];
  selectorContentRows: Record<string, unknown>[];
  selectorLibraryRows: Record<string, unknown>[];
  threadContentRows: Record<string, unknown>[];
  threadLibraryRows: Record<string, unknown>[];
  referenceRows: ThreadReferenceRow[];
  messageCountByThreadId: Map<string, number>;
};

export function createThreadRowAccumulator(): ThreadRowAccumulator {
  return {
    unsavedContentRows: [],
    unsavedLibraryRows: [],
    selectorContentRows: [],
    selectorLibraryRows: [],
    threadContentRows: [],
    threadLibraryRows: [],
    referenceRows: [],
    messageCountByThreadId: new Map<string, number>(),
  };
}

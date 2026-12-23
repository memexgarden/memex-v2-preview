export type LegacyLibraryLookup = {
  legacyId: string;
  typeHint?: string | null;
};
export function legacyLookupKey(entry: LegacyLibraryLookup): string {
  const typeHint = entry.typeHint ?? "";
  return `${typeHint}|${entry.legacyId}`;
}

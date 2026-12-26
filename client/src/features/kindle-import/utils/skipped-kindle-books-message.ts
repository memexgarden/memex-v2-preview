import type { KindleImportSkippedBook } from "./dashboard-import";

// Three clipped titles, the counts and the next step stay below the 240
// characters that an error message can show.
const MAX_NAMED_SKIPPED_BOOKS = 3;
const MAX_SKIPPED_TITLE_LENGTH = 40;

export function formatSkippedKindleImportBooksMessage(
  skippedBooks: KindleImportSkippedBook[],
): string | null {
  if (skippedBooks.length === 0) {
    return null;
  }

  const noun = skippedBooks.length === 1 ? "book was" : "books were";
  const titles = skippedBooks
    .slice(0, MAX_NAMED_SKIPPED_BOOKS)
    .map(({ title }) =>
      title.length > MAX_SKIPPED_TITLE_LENGTH
        ? `${title.slice(0, MAX_SKIPPED_TITLE_LENGTH - 1).trimEnd()}…`
        : title,
    )
    .join(", ");
  const hiddenCount = skippedBooks.length - MAX_NAMED_SKIPPED_BOOKS;
  const more = hiddenCount > 0 ? ` and ${hiddenCount} more` : "";
  return `${skippedBooks.length} Kindle ${noun} skipped because no ISBN was found: ${titles}${more}. Contact support for help.`;
}

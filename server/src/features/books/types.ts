import type { BookContentEntity } from "@app/common/features/page-interactions/types";

export type BookProviderMatchConfidence = "high" | "medium" | "low";

export type BookMetadataPatch = Partial<BookContentEntity> & {
  google_books?: NonNullable<BookContentEntity["google_books"]>;
  open_library?: NonNullable<BookContentEntity["open_library"]>;
};

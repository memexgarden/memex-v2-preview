import type { BookContentEntity } from "@app/common/features/page-interactions/types";

export type BookProviderMatchConfidence = "high" | "medium" | "low";

export type BookMetadataPatch = Partial<BookContentEntity> & {
  google_books?: NonNullable<BookContentEntity["google_books"]>;
  open_library?: NonNullable<BookContentEntity["open_library"]>;
};

export type OpenLibraryEditionDoc = {
  key?: string;
  title?: string;
  subtitle?: string;
  full_title?: string;
  publisher?: string[];
  language?: string[];
  isbn?: string[];
  cover_i?: number;
  number_of_pages?: number;
};

export type OpenLibraryDoc = {
  key?: string;
  title?: string;
  author_name?: string[];
  author_key?: string[];
  first_publish_year?: number;
  publisher?: string[];
  language?: string[];
  isbn?: string[];
  cover_i?: number;
  edition_key?: string[];
  number_of_pages_median?: number;
  subject?: string[];
  editions?: {
    docs?: OpenLibraryEditionDoc[];
  };
};

export type OpenLibraryAuthorDoc = {
  key?: string;
  name?: string;
  alternate_names?: string[];
  work_count?: number;
  top_work?: string;
};

export type OpenLibrarySearchQuery =
  { q: string; authorKey?: string } | { title: string; author: string };

export interface BookMetadataProviderServiceInterface {
  searchOpenLibrary(params: {
    query: OpenLibrarySearchQuery;
    limit: number;
    signal?: AbortSignal;
  }): Promise<OpenLibraryDoc[]>;
  searchOpenLibraryAuthors(params: {
    author: string;
    limit: number;
    signal?: AbortSignal;
  }): Promise<OpenLibraryAuthorDoc[]>;
}

export type BookCover = { bytes: Uint8Array; contentType: string };

export interface BooksServiceInterface extends BookMetadataProviderServiceInterface {
  fetchBookCover(
    sourceUrl: string,
    options?: { signal?: AbortSignal },
  ): Promise<BookCover>;
}

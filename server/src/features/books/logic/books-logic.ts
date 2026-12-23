import { Logic } from "@app/common/features/core/logic/logic";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeBookIsbns } from "@app/common/features/core/utils/content/book-identity";
import type { BookMetadataProviderServiceInterface } from "../types";
import type { BookMetadataPatch } from "../types";
import {
  getOpenLibrarySearchText,
  normalizeSearchText,
  toTrimmedString,
} from "../utils/matching";
import {
  buildOpenLibraryMetadataPatch,
  extractOpenLibraryIsbn13Values,
  getOpenLibraryCoverId,
} from "../utils/open-library-metadata";
import {
  getFallbackTitleSearchQueries,
  removeTrailingAuthorSuffixFromTitle,
} from "../utils/open-library-title-match";
import {
  getFirstSearchableAuthor,
  getOpenLibraryAuthorScore,
  isDomainLikeAuthor,
  normalizeOpenLibraryAuthorKey,
} from "../utils/open-library-author-match";
import {
  getTitleAuthorMatchesFromDocs,
  selectTitleAuthorMatch,
} from "../utils/open-library-match-selection";

interface BooksLogicProps {
  books: BookMetadataProviderServiceInterface;
}

export class BooksLogic extends Logic<BooksLogicProps, Record<string, never>> {
  constructor(deps: BooksLogicProps) {
    super({ deps, initialState: {} });
  }

  async enrichBook(
    entity: Partial<BookContentEntity>,
  ): Promise<BookMetadataPatch> {
    const isbnMatch = await this.lookupByIsbn(entity);
    if (isbnMatch) {
      return isbnMatch;
    }

    return (await this.lookupByTitleAuthor(entity)) ?? {};
  }

  private async lookupByIsbn(
    entity: Partial<BookContentEntity>,
  ): Promise<BookMetadataPatch | null> {
    const isbns = normalizeBookIsbns([
      ...(entity.isbn_13 ?? []),
      ...(entity.isbn_10 ?? []),
    ]);
    if (isbns.length === 0) {
      return null;
    }

    for (const isbn of isbns) {
      const docs = await this.deps.books.searchOpenLibrary({
        query: { q: `isbn:${isbn}` },
        limit: 10,
      });
      const exactDoc = docs.find((doc) =>
        extractOpenLibraryIsbn13Values(doc).includes(isbn),
      );
      if (exactDoc) {
        return buildOpenLibraryMetadataPatch({
          doc: exactDoc,
          confidence: "high",
          reason: "isbn",
        });
      }
    }

    return null;
  }

  private async lookupByTitleAuthor(
    entity: Partial<BookContentEntity>,
  ): Promise<BookMetadataPatch | null> {
    const title = removeTrailingAuthorSuffixFromTitle({
      title: toTrimmedString(entity.title),
      authors: entity.authors,
    });
    const author = getFirstSearchableAuthor(entity.authors);
    if (!title || !author) {
      return null;
    }

    const incomingAuthors = Array.isArray(entity.authors)
      ? entity.authors.filter(
          (value): value is string =>
            typeof value === "string" &&
            Boolean(value.trim()) &&
            !isDomainLikeAuthor(value),
        )
      : [];
    const strictMatches = getTitleAuthorMatchesFromDocs({
      title,
      incomingAuthors,
      resolvedAuthorKeys: new Set(),
      docs: await this.deps.books.searchOpenLibrary({
        query: {
          title: getOpenLibrarySearchText(title),
          author: getOpenLibrarySearchText(author),
        },
        limit: 10,
      }),
    });
    const titleAuthorMatch = selectTitleAuthorMatch(strictMatches);
    if (
      titleAuthorMatch &&
      titleAuthorMatch.authorMatchStrength === "exact" &&
      typeof getOpenLibraryCoverId({
        doc: titleAuthorMatch.doc,
        edition: titleAuthorMatch.edition,
      }) === "number" &&
      !titleAuthorMatch.requiresFallbackRanking
    ) {
      return buildOpenLibraryMetadataPatch({
        doc: titleAuthorMatch.doc,
        edition: titleAuthorMatch.edition,
        confidence: titleAuthorMatch.confidence,
        reason: titleAuthorMatch.reason,
      });
    }

    const resolvedAuthorKeys = await this.resolveAuthorKeys({
      title,
      author: getOpenLibrarySearchText(author),
    });
    const resolvedAuthorKeySet = new Set(resolvedAuthorKeys);
    const fallbackMatches = [...strictMatches];
    for (const titleSearchQuery of getFallbackTitleSearchQueries({
      title,
      authors: incomingAuthors,
    })) {
      for (const resolvedAuthorKey of resolvedAuthorKeys) {
        fallbackMatches.push(
          ...getTitleAuthorMatchesFromDocs({
            title,
            incomingAuthors,
            resolvedAuthorKeys: resolvedAuthorKeySet,
            docs: await this.deps.books.searchOpenLibrary({
              query: {
                q: titleSearchQuery,
                authorKey: resolvedAuthorKey,
              },
              limit: 10,
            }),
          }),
        );
      }
      fallbackMatches.push(
        ...getTitleAuthorMatchesFromDocs({
          title,
          incomingAuthors,
          resolvedAuthorKeys: resolvedAuthorKeySet,
          docs: await this.deps.books.searchOpenLibrary({
            query: { q: titleSearchQuery },
            limit: 10,
          }),
        }),
      );
      const selectedMatch = selectTitleAuthorMatch(fallbackMatches);
      if (selectedMatch) {
        return buildOpenLibraryMetadataPatch({
          doc: selectedMatch.doc,
          edition: selectedMatch.edition,
          confidence: selectedMatch.confidence,
          reason: selectedMatch.reason,
        });
      }
    }
    return null;
  }

  private async resolveAuthorKeys(params: {
    title: string;
    author: string;
  }): Promise<string[]> {
    if (!normalizeSearchText(params.author)) {
      return [];
    }

    const docs = await this.deps.books.searchOpenLibraryAuthors({
      author: params.author,
      limit: 20,
    });
    const scoredDocs = docs
      .map((doc) => {
        const key = normalizeOpenLibraryAuthorKey(doc.key ?? "");
        const score = getOpenLibraryAuthorScore({
          title: params.title,
          author: params.author,
          doc,
        });
        return key && typeof score === "number" ? { key, score } : null;
      })
      .filter((match): match is { key: string; score: number } => match != null)
      .sort((left, right) => right.score - left.score);
    const bestScore = scoredDocs[0]?.score;
    if (typeof bestScore !== "number" || bestScore < 60) {
      return [];
    }

    return [
      ...new Set(
        scoredDocs
          .filter((match) => match.score >= 60 && bestScore - match.score <= 5)
          .slice(0, 3)
          .map((match) => match.key),
      ),
    ];
  }
}

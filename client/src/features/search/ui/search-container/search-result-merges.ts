import type { SearchLogicCore } from "./search-logic-core";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchResultEntity } from "../../types";
import { getContentEntityIdentityIds } from "@/features/core/utils/content-entity-cache";
import { removePendingSearchEntryResults } from "./pending-search-entry-results";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";

/** What the result merges read and change in the SearchLogic. */
export type SearchResultMergesContext = Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getState" | "setState"
>;

/** Merges created, changed and pending entries into the search results. */
export function createSearchResultMerges(ctx: SearchResultMergesContext) {
  const mergeCreatedEntityIntoResults = (
    entity: ContentEntity,
  ): SearchResultEntity[] => {
    const scopedContentEntityIds = ctx.getInputs().contentEntitySet?.ids;
    if (scopedContentEntityIds != null) {
      const entityIdentityIds = getContentEntityIdentityIds(entity);
      if (!scopedContentEntityIds.some((id) => entityIdentityIds.has(id))) {
        return ctx.getState().filteredResults;
      }
    }

    const createdContentEntityId = (
      entity as ContentEntity & {
        contentEntityId?: string;
      }
    ).contentEntityId;
    const pendingUploadIndex =
      createdContentEntityId == null
        ? -1
        : ctx
            .getState()
            .filteredResults.findIndex(
              (result) =>
                result.pendingImageUpload?.contentEntityId ===
                createdContentEntityId,
            );

    if (pendingUploadIndex !== -1) {
      const pendingResult = ctx.getState().filteredResults[
        pendingUploadIndex
      ] as SearchResultEntity;
      const mergedEntity: SearchResultEntity = {
        ...pendingResult,
        id: entity.id,
        updated_at: entity.updated_at,
        tag_ids: entity.tag_ids ?? pendingResult.tag_ids,
        pendingImageUpload: pendingResult.pendingImageUpload
          ? {
              ...pendingResult.pendingImageUpload,
              progress: 1,
              status: "complete",
              errorMessage: undefined,
            }
          : undefined,
        isFake: false,
        fakeType: undefined,
        ...(pendingResult.renderKey != null
          ? { renderKey: pendingResult.renderKey }
          : {}),
      };

      return ctx
        .getState()
        .filteredResults.map((result, index) =>
          index === pendingUploadIndex ? mergedEntity : result,
        );
    }

    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex((result) => result.id === entity.id);

    if (existingIndex === -1) {
      if (ctx.getState().query.trim() !== "") {
        return ctx.getState().filteredResults;
      }
      return [entity, ...ctx.getState().filteredResults];
    }

    const existingResult = ctx.getState().filteredResults[
      existingIndex
    ] as SearchResultEntity;
    const mergedEntity: SearchResultEntity = {
      ...entity,
      ...(existingResult.renderKey != null
        ? { renderKey: existingResult.renderKey }
        : {}),
    };

    return ctx
      .getState()
      .filteredResults.map((result, index) =>
        index === existingIndex ? mergedEntity : result,
      );
  };

  const mergeUpdatedEntityIntoResults = (
    entity: ContentEntity,
  ): SearchResultEntity[] => {
    const matchingIndex = ctx.getState().filteredResults.findIndex((result) => {
      return (
        result.id === entity.id ||
        (entity.type === "pdf" &&
          result.fakeType === "pending-pdf-import" &&
          result.pendingPdfImport?.status === "uploading")
      );
    });

    if (matchingIndex === -1) {
      return ctx.getState().filteredResults;
    }

    const existingResult = ctx.getState().filteredResults[
      matchingIndex
    ] as SearchResultEntity;
    const mergedEntity = {
      ...existingResult,
      ...(entity as SearchResultEntity),
      isFake:
        existingResult.fakeType === "pending-pdf-import"
          ? false
          : existingResult.isFake,
      fakeType:
        existingResult.fakeType === "pending-pdf-import"
          ? undefined
          : existingResult.fakeType,
      pendingPdfImport:
        existingResult.fakeType === "pending-pdf-import"
          ? undefined
          : existingResult.pendingPdfImport,
      ...(existingResult.renderKey != null
        ? { renderKey: existingResult.renderKey }
        : {}),
    } as SearchResultEntity;

    return ctx
      .getState()
      .filteredResults.map((result, index) =>
        index === matchingIndex ? mergedEntity : result,
      );
  };

  const upsertPendingImageUploadResult = (
    entity: SearchResultEntity,
  ): SearchResultEntity[] => {
    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex(
        (result) =>
          result.fakeType === "pending-image-upload" &&
          result.pendingImageUpload?.tempId ===
            entity.pendingImageUpload?.tempId,
      );

    if (existingIndex === -1) {
      return [entity, ...ctx.getState().filteredResults];
    }

    return ctx.getState().filteredResults.map((result, index) =>
      index === existingIndex
        ? {
            ...entity,
            ...(result.renderKey != null
              ? { renderKey: result.renderKey }
              : {}),
          }
        : result,
    );
  };

  const upsertPendingMobileImageFetchResult = (
    entity: SearchResultEntity,
  ): SearchResultEntity[] => {
    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex(
        (result) =>
          result.fakeType === "pending-search-entry" && result.id === entity.id,
      );

    if (existingIndex === -1) {
      return [entity, ...ctx.getState().filteredResults];
    }

    return ctx.getState().filteredResults.map((result, index) =>
      index === existingIndex
        ? {
            ...entity,
            ...(result.renderKey != null
              ? { renderKey: result.renderKey }
              : {}),
          }
        : result,
    );
  };

  const upsertPendingPdfImportResult = (
    entity: SearchResultEntity,
  ): SearchResultEntity[] => {
    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex(
        (result) =>
          result.fakeType === "pending-pdf-import" &&
          result.pendingPdfImport?.tempId === entity.pendingPdfImport?.tempId,
      );

    if (existingIndex === -1) {
      return [entity, ...ctx.getState().filteredResults];
    }

    return ctx.getState().filteredResults.map((result, index) =>
      index === existingIndex
        ? {
            ...entity,
            ...(result.renderKey != null
              ? { renderKey: result.renderKey }
              : {}),
          }
        : result,
    );
  };

  const updatePendingPdfImportResult = (
    tempId: string,
    updater: (entity: SearchResultEntity) => SearchResultEntity,
  ) => {
    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex(
        (result) =>
          result.fakeType === "pending-pdf-import" &&
          result.pendingPdfImport?.tempId === tempId,
      );

    if (existingIndex === -1) {
      return;
    }

    const nextResults = ctx
      .getState()
      .filteredResults.map((result, index) =>
        index === existingIndex
          ? updater(result as SearchResultEntity)
          : result,
      );

    ctx.setState({
      filteredResults: nextResults,
    });
  };

  const updatePendingImageUploadResult = (
    tempId: string,
    updater: (entity: SearchResultEntity) => SearchResultEntity,
  ) => {
    const existingIndex = ctx
      .getState()
      .filteredResults.findIndex(
        (result) =>
          result.fakeType === "pending-image-upload" &&
          result.pendingImageUpload?.tempId === tempId,
      );

    if (existingIndex === -1) {
      return;
    }

    const nextResults = ctx
      .getState()
      .filteredResults.map((result, index) =>
        index === existingIndex
          ? updater(result as SearchResultEntity)
          : result,
      );

    ctx.setState({
      filteredResults: nextResults,
    });
  };

  const removePendingSearchEntryResult = (params: {
    id: string;
    url?: string;
  }): void => {
    const nextResults = removePendingSearchEntryResults(
      ctx.getState().filteredResults,
      params,
    );
    if (nextResults !== ctx.getState().filteredResults) {
      ctx.setState({ filteredResults: nextResults });
    }
  };

  const dismissPendingSearchEntry = (id: string): void => {
    ctx.deps.globalLogic.removePendingSearchEntry(id);
    removePendingSearchEntryResult({ id });
  };

  const removePendingSearchEntriesForUrl = (url: string): void => {
    const normalizedUrl = normalizeUrl(url);
    for (const [id, entry] of Object.entries(
      ctx.deps.globalLogic.state.pendingSearchEntries,
    )) {
      if (normalizeUrl(entry.url) === normalizedUrl) {
        ctx.deps.globalLogic.removePendingSearchEntry(id);
      }
    }
  };

  return {
    mergeCreatedEntityIntoResults,
    mergeUpdatedEntityIntoResults,
    upsertPendingImageUploadResult,
    upsertPendingMobileImageFetchResult,
    upsertPendingPdfImportResult,
    updatePendingPdfImportResult,
    updatePendingImageUploadResult,
    removePendingSearchEntryResult,
    dismissPendingSearchEntry,
    removePendingSearchEntriesForUrl,
  };
}

export type SearchResultMerges = ReturnType<typeof createSearchResultMerges>;

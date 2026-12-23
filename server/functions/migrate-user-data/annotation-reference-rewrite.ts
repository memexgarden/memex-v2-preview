import {
  mapLegacyImageIdDeterministic,
  mapLibraryIdDeterministic,
  mapTagIdDeterministic,
} from "./deterministic-ids.ts";
import {
  normalizeLegacyImageReferenceId,
  normalizeLegacyReferenceId,
} from "./legacy-images.ts";

export async function rewriteProseMirrorReferenceIds(input: {
  value: unknown;
  userId: string;
  resolveLibraryId?: (
    legacyId: string,
  ) => Promise<string | null> | string | null;
  unresolvedReferenceIdPolicy?:
    "map-deterministic-library-id" | "keep-legacy-id";
}): Promise<unknown> {
  const {
    value,
    userId,
    resolveLibraryId,
    unresolvedReferenceIdPolicy = "map-deterministic-library-id",
  } = input;
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item) =>
        rewriteProseMirrorReferenceIds({
          value: item,
          userId,
          resolveLibraryId,
          unresolvedReferenceIdPolicy,
        }),
      ),
    );
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    const pickReferenceId = (
      candidate: unknown,
      options?: { imageId?: boolean },
    ): string | null => {
      if (options?.imageId) {
        return normalizeLegacyImageReferenceId(candidate);
      }
      return normalizeLegacyReferenceId(candidate);
    };
    const selectedImageReferenceId =
      pickReferenceId(source.imageId, { imageId: true }) ??
      pickReferenceId(source.image_id, { imageId: true });
    const selectedReferenceId =
      pickReferenceId(source.selectorId) ??
      pickReferenceId(source.selector_id) ??
      selectedImageReferenceId ??
      pickReferenceId(source.contentId) ??
      pickReferenceId(source.content_id);
    if (selectedReferenceId) {
      if (selectedImageReferenceId) {
        const resolvedLibraryId = resolveLibraryId
          ? await resolveLibraryId(selectedImageReferenceId)
          : null;
        output.contentId =
          resolvedLibraryId ??
          (await mapLegacyImageIdDeterministic(
            userId,
            selectedImageReferenceId,
          ));
      } else if (unresolvedReferenceIdPolicy === "keep-legacy-id") {
        const resolvedLibraryId = resolveLibraryId
          ? await resolveLibraryId(selectedReferenceId)
          : null;
        output.contentId = resolvedLibraryId ?? selectedReferenceId;
      } else {
        const resolvedLibraryId = resolveLibraryId
          ? await resolveLibraryId(selectedReferenceId)
          : null;
        output.contentId =
          resolvedLibraryId ??
          (await mapLibraryIdDeterministic(userId, selectedReferenceId));
      }
    }
    for (const [key, child] of Object.entries(source)) {
      if (
        key === "contentId" ||
        key === "content_id" ||
        key === "selectorId" ||
        key === "selector_id" ||
        key === "imageId" ||
        key === "image_id"
      ) {
        continue;
      }
      if (
        (key === "tagId" || key === "tag_id") &&
        typeof child === "string" &&
        child.trim() !== "" &&
        child !== "null"
      ) {
        output[key] = await mapTagIdDeterministic(userId, child);
        continue;
      }
      output[key] = await rewriteProseMirrorReferenceIds({
        value: child,
        userId,
        resolveLibraryId,
        unresolvedReferenceIdPolicy,
      });
    }
    return output;
  }
  return value;
}

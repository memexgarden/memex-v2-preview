import { validate as isUuid, v5 } from "uuid";
import { UUID_NAMESPACE } from "../../../common/src/features/ids/utils/uuid-namespace.ts";
import { parseLegacyImageIdentifier } from "./legacy-images.ts";
import {
  DETERMINISTIC_USER_OWNED_CONTENT_TYPES,
  EXTERNAL_CONTENT_TYPES,
  TEXT_ENCODER,
} from "./migration-constants.ts";

const uuidV5 = async (name: string): Promise<string> =>
  v5(TEXT_ENCODER.encode(name), UUID_NAMESPACE);

export const mapContentIdDeterministic = async (
  userId: string,
  legacyId: string,
): Promise<string> =>
  isUuid(legacyId)
    ? legacyId.toLowerCase()
    : uuidV5(`${userId}:content:${legacyId}`);

export const mapLegacyImageIdDeterministic = async (
  userId: string,
  legacyId: string,
): Promise<string> =>
  mapContentIdDeterministic(
    userId,
    parseLegacyImageIdentifier(legacyId).legacyId,
  );

export const mapContentIdByTypeDeterministic = async (
  userId: string,
  legacyId: string,
  type: string,
): Promise<string> =>
  type === "image"
    ? mapLegacyImageIdDeterministic(userId, legacyId)
    : EXTERNAL_CONTENT_TYPES.has(type)
      ? uuidV5(`shared-content:${legacyId}`)
      : DETERMINISTIC_USER_OWNED_CONTENT_TYPES.has(type)
        ? uuidV5(`${userId}:${legacyId}`)
        : mapContentIdDeterministic(userId, legacyId);

export const mapLibraryIdDeterministic = async (
  userId: string,
  legacyIdOrContentId: string,
): Promise<string> => {
  const mappedContentId = await mapContentIdDeterministic(
    userId,
    legacyIdOrContentId,
  );
  return uuidV5(`${userId}:${mappedContentId}`);
};

export const mapLibraryIdByTypeDeterministic = async (
  userId: string,
  legacyId: string,
  type: string,
): Promise<string> => {
  if (type === "image") {
    return mapLegacyImageIdDeterministic(userId, legacyId);
  }
  const mappedContentId = await mapContentIdByTypeDeterministic(
    userId,
    legacyId,
    type,
  );
  return uuidV5(`${userId}:${mappedContentId}`);
};

export const mapTagIdDeterministic = async (
  userId: string,
  legacyId: string,
): Promise<string> =>
  isUuid(legacyId)
    ? legacyId.toLowerCase()
    : uuidV5(`${userId}:tag:${legacyId}`);

export const mapFolderIdDeterministic = async (
  userId: string,
  legacyId: string,
): Promise<string> =>
  isUuid(legacyId)
    ? legacyId.toLowerCase()
    : uuidV5(`${userId}:folder:${legacyId}`);

export const mapPromptTemplateIdDeterministic = async (
  userId: string,
  legacyId: string,
): Promise<string> =>
  isUuid(legacyId)
    ? legacyId.toLowerCase()
    : uuidV5(`${userId}:prompt:${legacyId}`);

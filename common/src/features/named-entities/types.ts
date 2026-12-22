export type NamedEntityKind =
  | "person"
  | "organization"
  | "location"
  | "product"
  | "event"
  | "work"
  | "other";

export type NamedEntityFeedbackType =
  "wrong_entity" | "not_present" | "wrong_kind" | "duplicate_entity" | "other";

export type NamedEntityExtractionCertainty =
  "likely" | "uncertain" | "unlikely";

export type NamedEntityQueryRole = "subject" | "reference" | "excluded";

export type NamedEntityQueryMention = {
  key: string;
  text: string;
  canonicalNameHint?: string;
  kind?: NamedEntityKind;
  certainty: "likely" | "uncertain";
  role: NamedEntityQueryRole;
  anchorKeys?: string[];
};

export type NamedEntity = {
  id: string;
  canonicalName: string;
  normalizedName: string;
  kind: NamedEntityKind;
  description?: string;
  disambiguationHint?: string;
};

export type NamedEntityAssociation = {
  namedEntity: NamedEntity;
  extractionCertainty: NamedEntityExtractionCertainty;
  evidenceCount: number;
};

export type NamedEntityFilterOption = NamedEntity & {
  associationCount: number;
};

export type NamedEntityFilterCursor = {
  associationCount: number;
  namedEntityId: string;
};

export type NamedEntityFilterOptionsPage = {
  options: NamedEntityFilterOption[];
  hasMore: boolean;
  nextCursor?: NamedEntityFilterCursor;
};

export type SearchNamedEntityFilterOptionsInput = {
  query?: string;
  limit?: number;
  cursor?: NamedEntityFilterCursor;
};

export type SearchNamedEntityFilterOptionsOutput = NamedEntityFilterOptionsPage;

export function normalizeNamedEntityText(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^\p{L}\p{N}'&.@#]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isNamedEntityExtractionCertainty(
  value: string,
): value is NamedEntityExtractionCertainty {
  return value === "likely" || value === "uncertain" || value === "unlikely";
}

export function getNamedEntityExtractionCertaintyRank(
  certainty: NamedEntityExtractionCertainty,
): number {
  switch (certainty) {
    case "likely":
      return 3;
    case "uncertain":
      return 2;
    case "unlikely":
      return 1;
  }
}

export type NamedEntitySearchEvidence = {
  namedEntityId: string;
  mentionKey: string;
  role: NamedEntityQueryRole;
  sourceContentEntityId: string;
  chunkId: string;
  association: "direct" | "page";
  confidence: number;
  similarity: number;
  anchorKeys?: string[];
  certainty?: "likely" | "uncertain";
  witnessChunkId?: string;
};

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export const parseNamedEntitySearchEvidence = (
  rawEvidence: unknown,
): NamedEntitySearchEvidence[] => {
  if (rawEvidence == null) {
    return [];
  }
  if (!Array.isArray(rawEvidence)) {
    throw new Error("Invalid named entity search evidence payload");
  }

  return rawEvidence.map((value): NamedEntitySearchEvidence => {
    if (value == null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Invalid named entity search evidence record");
    }
    const {
      namedEntityId,
      mentionKey,
      role,
      sourceContentEntityId,
      chunkId,
      association,
      confidence,
      similarity,
      anchorKeys,
      certainty,
      witnessChunkId,
    } = value as Record<string, unknown>;
    if (
      !isNonEmptyString(namedEntityId) ||
      !isNonEmptyString(mentionKey) ||
      !isNonEmptyString(sourceContentEntityId) ||
      !isNonEmptyString(chunkId) ||
      (role !== "subject" && role !== "reference" && role !== "excluded") ||
      (association !== "direct" && association !== "page") ||
      typeof confidence !== "number" ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1 ||
      typeof similarity !== "number" ||
      !Number.isFinite(similarity) ||
      (anchorKeys != null &&
        (!Array.isArray(anchorKeys) || !anchorKeys.every(isNonEmptyString))) ||
      (certainty != null &&
        certainty !== "likely" &&
        certainty !== "uncertain") ||
      (witnessChunkId != null && !isNonEmptyString(witnessChunkId))
    ) {
      throw new Error("Invalid named entity search evidence record");
    }
    return {
      namedEntityId,
      mentionKey,
      role,
      sourceContentEntityId,
      chunkId,
      association,
      confidence,
      similarity,
      ...(anchorKeys == null ? {} : { anchorKeys }),
      ...(certainty == null ? {} : { certainty }),
      ...(witnessChunkId == null ? {} : { witnessChunkId }),
    };
  });
};

/** Shared identity taxonomy. Content extraction and query interpretation use it. */
export const NAMED_ENTITY_TAXONOMY_INSTRUCTIONS = [
  "Extract specific named people, organizations, places, products, events, and named works.",
  "Kind labels:",
  "- person: a specific human or fictional character, e.g. Sarah Kerrigan, Jim Raynor, Steve Jobs.",
  "- organization: a company, institution, team, government body, fictional faction, species/faction acting as a group, e.g. Blizzard Entertainment, United Nations, Zerg, Protoss.",
  "- location: a real or fictional place, planet, region, building, or venue, e.g. Aiur, Char, Vietnam, Koprulu Sector.",
  "- product: a commercial or technical product, device, app, service, platform, protocol, or game/software product when discussed as a released product, e.g. iPhone, ChatGPT, StarCraft II.",
  "- event: a specific occurrence with a time or historical/plot moment, e.g. World War II, BlizzCon 2010, Battle of Endor. Do not use event for a franchise, game, species, or general topic.",
  "- work: a named creative/intellectual work such as a book, film, TV series, video game, song, article, franchise, or artwork when discussed as media/content, e.g. StarCraft, The Lord of the Rings, Wikipedia.",
  "- other: a specific named entity that does not fit the above. Do not use other for broad topics, common nouns, or weak associations.",
  "When a name could fit multiple kinds, choose the kind that best matches the local context. For fictional races/factions like Zerg or Protoss, prefer organization unless the text clearly discusses a game unit/product/work instead.",
] as const;

export const NAMED_ENTITY_QUERY_POLICY_VERSION = "named-entity-query-v1";

export type NamedEntityQueryMatchMethod =
  "exact" | "prefix" | "fuzzy" | "contextual";

export type ResolvedNamedEntityQueryEntity = {
  namedEntityId: string;
  mentionKey: string;
  text: string;
  role: NamedEntityQueryRole;
  confidence: number;
  anchorKeys?: string[];
  matchMethod?: NamedEntityQueryMatchMethod;
  canonicalName?: string;
  kind?: NamedEntityKind;
  certainty?: NamedEntityQueryMention["certainty"];
};

/** Per-request identity evidence; never an authorization scope or hard filter. */
export type NamedEntityRetrievalPlan = {
  version: string;
  entities: ResolvedNamedEntityQueryEntity[];
};

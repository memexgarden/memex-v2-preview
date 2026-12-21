import type { SearchPhraseGroup } from "@app/common/features/search/utils";

export const serializeSearchPhraseGroups = (
  phraseGroups?: SearchPhraseGroup[],
):
  | Array<{
      phrase: string;
      weight: number;
    }>
  | undefined =>
  phraseGroups && phraseGroups.length > 0
    ? phraseGroups.map((phraseGroup) => ({
        phrase: phraseGroup.phrase,
        weight: phraseGroup.weight,
      }))
    : undefined;

import type { SearchIncludeNotesOption } from "@app/common/features/cloud-functions/services/types";

export const normalizeIncludeNotesForRpc = (
  includeNotes: SearchIncludeNotesOption | undefined,
): boolean | { personal: boolean; social: boolean; excludePrivate?: true } => {
  if (includeNotes === true) {
    return true;
  }

  if (includeNotes == null || includeNotes === false) {
    return {
      personal: false,
      social: false,
    };
  }

  return {
    personal: includeNotes.personal === true,
    social: includeNotes.social === true,
    ...(includeNotes.excludePrivate === true ? { excludePrivate: true } : {}),
  };
};

export const normalizeIncludeNotesOption = (
  value?: SearchIncludeNotesOption,
): { personal: boolean; social: boolean } => {
  if (value === true) {
    return { personal: true, social: true };
  }
  if (value == null || value === false) {
    return { personal: false, social: false };
  }
  return {
    personal: value.personal === true,
    social: value.social === true,
  };
};

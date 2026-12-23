import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import {
  X_OWN_KEY_REQUIRED_FIELDS,
  type XDeveloperCredentialInput,
} from "@app/common/features/twitter/types";

export type XDeveloperCredentialFieldHints = Partial<
  Record<keyof XDeveloperCredentialInput, string | null>
>;

/** Every credential field with its saved hint, or empty. */
export function getSavedXDeveloperCredentialHints(
  fieldHints: XDeveloperCredentialFieldHints,
): XDeveloperCredentialInput {
  return {
    ...createEmptyXDeveloperCredentials(),
    ...Object.fromEntries(
      Object.keys(createEmptyXDeveloperCredentials()).map((field) => [
        field,
        fieldHints[field as keyof XDeveloperCredentialInput] ?? "",
      ]),
    ),
  };
}

/** The typed credentials to save, or null when one is missing or none changed. */
export function getChangedXDeveloperCredentials(
  credentials: XDeveloperCredentialInput,
  fieldHints: XDeveloperCredentialFieldHints | undefined,
): XDeveloperCredentialInput | null {
  const changedCredentials: XDeveloperCredentialInput = {};
  let hasAllCredentials = true;
  for (const requiredField of X_OWN_KEY_REQUIRED_FIELDS) {
    const value = (credentials[requiredField] ?? "").trim();
    const hint = fieldHints?.[requiredField] ?? "";
    if (!value) hasAllCredentials = false;
    else if (value !== hint) changedCredentials[requiredField] = value;
  }
  if (!hasAllCredentials || Object.keys(changedCredentials).length === 0) {
    return null;
  }
  return changedCredentials;
}

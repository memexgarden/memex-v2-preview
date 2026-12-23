import { isNonEmptyString } from "~/features/core/utils/is-non-empty-string";

export function getPreferredString(
  ...values: Array<unknown>
): string | undefined {
  for (const value of values) {
    if (isNonEmptyString(value)) {
      return value.trim();
    }
  }

  return undefined;
}

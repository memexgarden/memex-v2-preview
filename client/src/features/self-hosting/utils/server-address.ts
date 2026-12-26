import { normalizeMemexInstanceOriginInput } from "@app/common/features/core/utils/public-endpoints";
import { createServerError } from "./server-error";

/** The origin of a typed server address. Throws a sentence for the person who typed it. */
export function parseServerAddress(value: string): string {
  try {
    return normalizeMemexInstanceOriginInput(value);
  } catch (cause) {
    throw createServerError(
      cause instanceof TypeError
        ? "Enter a valid address, for example memex.example.com."
        : "The address of a Memex server must start with https://.",
      { cause },
    );
  }
}

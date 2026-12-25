import { expect, it } from "vitest";
import { getFailedRequestMessage } from "@/features/cloud-functions/utils/cloud-function-response-error";
import { formatSavePageErrorMessage } from "./content-script-save-helpers";

it.each([
  ["Page too large", "Error saving page: Page too large"],
  [null, "Error saving page: Try again."],
])("shows only the reason %s of a refused page save", (reason, expected) => {
  const response = new Response(null, { status: 413, statusText: "Too Large" });
  const error = new Error(getFailedRequestMessage(response, reason));

  expect(formatSavePageErrorMessage(error)).toBe(expected);
});

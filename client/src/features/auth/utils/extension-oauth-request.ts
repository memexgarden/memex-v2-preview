import { generateUUID } from "@app/common/features/core/utils/generate-uuid";

type ExtensionOAuthResult = { isNewUser?: boolean } | void;

/** One OAuth request of the extension, from its start until its answer. */
export type ExtensionOAuthRequest = ReturnType<
  typeof createExtensionOAuthRequest
>;

export function createExtensionOAuthRequest() {
  const answer = Promise.withResolvers<ExtensionOAuthResult>();
  // The answer can come before the caller waits for it.
  answer.promise.catch(() => undefined);
  let isReplaced = false;
  return {
    id: generateUUID(),
    result: answer.promise,
    resolve: answer.resolve,
    reject: (error: Error) => answer.reject(error),
    /** Whether a newer request took the place of this one. */
    get isReplaced() {
      return isReplaced;
    },
    replace: () => {
      isReplaced = true;
      answer.reject(new Error("OAuth request cancelled"));
    },
  };
}

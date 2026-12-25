import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
} from "@app/common/features/core/utils/content/content-id-policy";

/** The other types get an ID that the server computes from their address. */
export function hasCallerChosenId(type: string | undefined): boolean {
  return (
    type !== "pdf" &&
    !isSharedContentType(type) &&
    !isDeterministicUserOwnedContentType(type)
  );
}

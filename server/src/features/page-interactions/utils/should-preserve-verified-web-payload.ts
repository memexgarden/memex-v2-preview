import type {
  PageEntity,
  SubstackPostEntity,
} from "./save-content-entity-shared";

export function shouldPreserveVerifiedWebPayload(
  entity: Partial<PageEntity | SubstackPostEntity>,
): boolean {
  if (
    entity.type !== "web" ||
    (entity.public_web_scope !== "shared-public-web" &&
      entity.public_web_scope !== "user-scoped-web")
  ) {
    return false;
  }

  return (
    entity.public_web_detection_evidence?.some(
      (evidence) =>
        evidence.type === "public-fetch-failed" ||
        evidence.type === "self-hosted-browser-copy" ||
        (entity.public_web_scope === "shared-public-web" &&
          evidence.type === "public-fetch-materially-less-content"),
    ) ?? false
  );
}

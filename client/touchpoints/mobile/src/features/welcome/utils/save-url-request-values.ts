import type { ContentEntity } from "@app/common/features/page-interactions/types";

export const MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS = 20_000;

export const MOBILE_SAVE_URL_SENT_PILL_MS = 2_400;

export const MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS = 8_000;

export const MOBILE_SAVE_URL_TOP_UP_SOURCE = "mobile-save-url-out-of-credits";

export const FEATUREBASE_HELP_URL = "https://help.memex.garden/";

export type SaveUrlRequestState = {
  url: string;
  source: "child-runtime" | "native-share";
  phase: "queued" | "sent";
};

export function getSavedContentEntityFromRpcResult(
  result: unknown,
): ContentEntity | null {
  if (!result || typeof result !== "object") {
    return null;
  }

  const entity = Reflect.get(result, "entity");
  if (!entity || typeof entity !== "object") {
    return null;
  }

  const id = Reflect.get(entity, "id");
  const type = Reflect.get(entity, "type");
  if (typeof id !== "string" || typeof type !== "string") {
    return null;
  }

  return entity as ContentEntity;
}

export type SaveUrlRequestFailureState = {
  url: string;
  requestId: string;
  errorMessage: string;
  errorCode?: string;
};

export type SaveUrlSentPillState = {
  id: string;
  url: string;
};

export const createSaveUrlSentPillState = (
  url: string,
): SaveUrlSentPillState => ({
  id: `${Date.now()}:${Math.random().toString(36).slice(2)}`,
  url,
});

export type FeaturebaseJwtRequestState = {
  resolve: (jwtToken: string | undefined) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

export const createMobileSaveUrlRequestId = (): string =>
  `mobile-save-url:${Date.now()}:${Math.random().toString(36).slice(2)}`;

export const createMobileSaveUrlTopUpRequestId = (): string =>
  `mobile-save-url-top-up:${Date.now()}:${Math.random().toString(36).slice(2)}`;

export const createMobileFeaturebaseJwtRequestId = (): string =>
  `mobile-featurebase-jwt:${Date.now()}:${Math.random().toString(36).slice(2)}`;

export function getRpcResponseErrorMessage(error: unknown): string | undefined {
  if (!error) {
    return undefined;
  }

  if (typeof error === "string") {
    return error;
  }

  if (
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }

  return String(error);
}

export function getRpcResponseErrorCode(error: unknown): string | undefined {
  if (
    error &&
    typeof error === "object" &&
    "errorCode" in error &&
    typeof error.errorCode === "string"
  ) {
    return error.errorCode;
  }

  return undefined;
}

export function buildFeaturebaseHelpUrl(params: {
  jwtToken?: string;
  theme: "dark" | "light";
}): string {
  const url = new URL(FEATUREBASE_HELP_URL);
  const jwtToken = params.jwtToken?.trim();

  if (jwtToken) {
    url.searchParams.set("jwt", jwtToken);
  }
  url.searchParams.set("theme", params.theme);

  return url.toString();
}

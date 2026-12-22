export const MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS = 20_000;

export const MOBILE_SAVE_URL_SENT_PILL_MS = 2_400;

export const MOBILE_SAVE_URL_TOP_UP_SOURCE = "mobile-save-url-out-of-credits";

const FEATUREBASE_HELP_URL = "https://help.memex.garden/";

export type SaveUrlRequestState = {
  url: string;
  source: "child-runtime" | "native-share";
  phase: "queued" | "sent";
};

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

export type FeaturebaseJwtRequestState = {
  resolve: (jwtToken: string | undefined) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

export const createMobileSaveUrlRequestId = (): string =>
  `mobile-save-url:${Date.now()}:${Math.random().toString(36).slice(2)}`;

export const createMobileSaveUrlTopUpRequestId = (): string =>
  `mobile-save-url-top-up:${Date.now()}:${Math.random().toString(36).slice(2)}`;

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

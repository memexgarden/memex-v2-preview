import { createBackendWorkflows, type XSyncConfig } from "../live/workflows";

const testXSyncConfig: XSyncConfig = {
  api: {
    oauthClientId: "",
    oauthClientSecret: "",
    consumerSecret: "",
    bearerToken: "",
  },
  importRunner: { serviceUrl: "", authToken: "" },
  webhookId: "",
  webhookEndpoint: {
    publicOrigin: "",
    apiUrl: "",
    publicFunctionsUrl: "",
  },
  isSelfHosted: false,
};

export function createTestBackendWorkflows(
  deps: Parameters<typeof createBackendWorkflows>[0],
) {
  return createBackendWorkflows({
    ...deps,
    selfHosted: deps.selfHosted ?? false,
    stripePriceIds: deps.stripePriceIds ?? {},
    pdfSourceStorageBucket: "pdf-assets",
    xSyncConfig: testXSyncConfig,
  });
}

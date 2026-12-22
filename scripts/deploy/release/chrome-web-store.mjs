/* oxlint-disable no-console -- CLI release script writes upload and publish status to stdout. */
import { Effect } from "effect";
import { execFileSync } from "node:child_process";
import { appendFile, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const repoRoot = path.resolve(__dirname, "../../..");

export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const API_ROOT = "https://chromewebstore.googleapis.com/v2";
export const UPLOAD_ROOT = "https://chromewebstore.googleapis.com/upload/v2";
export const V1_API_ROOT = "https://www.googleapis.com/chromewebstore/v1.1";
export const V1_UPLOAD_ROOT =
  "https://www.googleapis.com/upload/chromewebstore/v1.1";
const LOCAL_ENV_FILES = [".env", ".env.local"];
export const DEFAULT_EXTENSION_ZIP_PATH = path.join(
  repoRoot,
  "dist/release/extension/extension-production.zip",
);
const REQUIRED_ENV_NAMES = [
  "CHROME_WEB_STORE_EXTENSION_ID",
  "CHROME_WEB_STORE_CLIENT_ID",
  "CHROME_WEB_STORE_CLIENT_SECRET",
  "CHROME_WEB_STORE_REFRESH_TOKEN",
];

function readFlagValue(args, index, flagName) {
  const value = args[index + 1];
  if (value == null || value.startsWith("--")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return value;
}

export function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  const parsed = {
    publish: env.CHROME_WEB_STORE_PUBLISH === "true",
    checkAccess: false,
    skipBuild: false,
    zipPath: null,
    deployPercentage: env.CHROME_WEB_STORE_DEPLOY_PERCENTAGE ?? null,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
      continue;
    }

    if (arg === "--publish") {
      parsed.publish = true;
      continue;
    }

    if (arg === "--no-publish") {
      parsed.publish = false;
      continue;
    }

    if (arg === "--check-access") {
      parsed.checkAccess = true;
      continue;
    }

    if (arg === "--skip-build") {
      parsed.skipBuild = true;
      continue;
    }

    if (arg === "--zip") {
      parsed.zipPath = readFlagValue(argv, index, "--zip");
      index += 1;
      continue;
    }

    if (arg === "--deploy-percentage") {
      parsed.deployPercentage = readFlagValue(argv, index, "--deploy-percentage");
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return parsed;
}

function printHelp() {
  console.log(`Usage:
  node scripts/deploy/release/chrome-web-store.mjs [options]
  pnpm run deploy:ext:chrome -- --publish

Required environment variables:
  CHROME_WEB_STORE_EXTENSION_ID
  CHROME_WEB_STORE_CLIENT_ID
  CHROME_WEB_STORE_CLIENT_SECRET
  CHROME_WEB_STORE_REFRESH_TOKEN

Optional environment variables:
  CHROME_WEB_STORE_PUBLISHER_ID   Uses Chrome Web Store API v2 when set.
  CHROME_WEB_STORE_API_VERSION    v1 or v2. Defaults to v2 when publisher ID is set, otherwise v1.

Options:
  --publish                    Submit the uploaded package for review.
  --no-publish                 Upload only. Default unless CHROME_WEB_STORE_PUBLISH=true.
  --check-access               Sign in and read the item's status, then stop without uploading.
  --skip-build                 Upload an existing zip instead of running pnpm run package:ext.
  --zip <path>                 Path to the packaged extension zip (defaults to dist/release/extension/extension-production.zip).
  --deploy-percentage <1-100>  Optional staged rollout percentage after publish.
`);
}

function buildProductionExtensionPackage() {
  execFileSync("pnpm", ["run", "package:ext"], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  return DEFAULT_EXTENSION_ZIP_PATH;
}

async function loadLocalEnvFiles() {
  for (const relativePath of LOCAL_ENV_FILES) {
    const envPath = path.join(repoRoot, relativePath);
    let content;

    try {
      content = await readFile(envPath, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") {
        continue;
      }
      throw error;
    }

    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (
        trimmed.length === 0 ||
        trimmed.startsWith("#") ||
        !trimmed.includes("=")
      ) {
        continue;
      }

      const separatorIndex = trimmed.indexOf("=");
      const key = trimmed.slice(0, separatorIndex).trim();
      const rawValue = trimmed.slice(separatorIndex + 1).trim();
      const value = rawValue.replace(/^(['"])(.*)\1$/, "$2");

      if (key.length > 0 && process.env[key] == null) {
        process.env[key] = value;
      }
    }
  }
}

function getTrimmedEnv(env, name) {
  const value = env[name];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function getItemName({ publisherId, extensionId }) {
  return `publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(extensionId)}`;
}

export function resolveConfig(env = process.env) {
  const missing = REQUIRED_ENV_NAMES.filter(
    (name) => getTrimmedEnv(env, name) == null,
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}`,
    );
  }

  const extensionId = getTrimmedEnv(env, "CHROME_WEB_STORE_EXTENSION_ID");
  const publisherId = getTrimmedEnv(env, "CHROME_WEB_STORE_PUBLISHER_ID");
  const clientId = getTrimmedEnv(env, "CHROME_WEB_STORE_CLIENT_ID");
  const clientSecret = getTrimmedEnv(env, "CHROME_WEB_STORE_CLIENT_SECRET");
  const refreshToken = getTrimmedEnv(env, "CHROME_WEB_STORE_REFRESH_TOKEN");
  const configuredVersion = getTrimmedEnv(env, "CHROME_WEB_STORE_API_VERSION");

  if (
    configuredVersion != null &&
    configuredVersion !== "v1" &&
    configuredVersion !== "v2"
  ) {
    throw new Error(
      `Invalid CHROME_WEB_STORE_API_VERSION "${configuredVersion}"; expected "v1" or "v2"`,
    );
  }

  const apiVersion = configuredVersion ?? (publisherId == null ? "v1" : "v2");
  if (apiVersion === "v2" && publisherId == null) {
    throw new Error(
      "CHROME_WEB_STORE_PUBLISHER_ID is required when using Chrome Web Store API v2",
    );
  }

  return {
    extensionId,
    publisherId,
    clientId,
    clientSecret,
    refreshToken,
    apiVersion,
    itemName:
      apiVersion === "v2" ? getItemName({ publisherId, extensionId }) : null,
  };
}

export function validateDeployPercentage(deployPercentage) {
  const percentage = Number(deployPercentage);
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
    throw new Error(
      `Deploy percentage must be a number from 1 to 100, received ${deployPercentage}`,
    );
  }

  return percentage;
}

export function buildTokenRequest({ clientId, clientSecret, refreshToken }) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  return {
    url: TOKEN_URL,
    options: {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    },
  };
}

export function buildUploadRequest({
  accessToken,
  apiVersion,
  extensionId,
  itemName,
  zipContent,
}) {
  const url =
    apiVersion === "v2"
      ? `${UPLOAD_ROOT}/${itemName}:upload`
      : `${V1_UPLOAD_ROOT}/items/${encodeURIComponent(extensionId)}?uploadType=media`;

  return {
    url,
    options: {
      method: apiVersion === "v2" ? "POST" : "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/zip",
      },
      body: zipContent,
    },
  };
}

export function buildFetchStatusRequest({ accessToken, itemName }) {
  return {
    url: `${API_ROOT}/${itemName}:fetchStatus`,
    options: {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  };
}

export function buildPublishRequest({
  accessToken,
  apiVersion,
  deployPercentage,
  extensionId,
  itemName,
}) {
  const url =
    apiVersion === "v2"
      ? `${API_ROOT}/${itemName}:publish`
      : `${V1_API_ROOT}/items/${encodeURIComponent(extensionId)}/publish`;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
  };
  const options = {
    method: "POST",
    headers,
  };

  if (
    apiVersion === "v1" &&
    deployPercentage != null &&
    deployPercentage !== ""
  ) {
    options.headers = {
      ...headers,
      "Content-Type": "application/json",
    };
    options.body = JSON.stringify({
      target: "default",
      deployPercentage: String(validateDeployPercentage(deployPercentage)),
    });
  }

  return { url, options };
}

export function buildSetDeployPercentageRequest({
  accessToken,
  itemName,
  deployPercentage,
}) {
  const percentage = validateDeployPercentage(deployPercentage);

  return {
    url: `${API_ROOT}/${itemName}:setPublishedDeployPercentage`,
    options: {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ deployPercentage: percentage }),
    },
  };
}

export function assertUploadAccepted(uploadResponse, apiVersion) {
  const uploadState = uploadResponse?.uploadState;
  const itemErrors = uploadResponse?.itemError;

  // Chrome Web Store API v1.1 can return HTTP 200 with uploadState=FAILURE or itemError entries.
  if (
    uploadState === "FAILURE" ||
    uploadState === "FAILED" ||
    uploadState === "NOT_FOUND" ||
    (Array.isArray(itemErrors) && itemErrors.length > 0)
  ) {
    throw new Error(
      `Chrome Web Store upload failed: ${JSON.stringify(uploadResponse)}`,
    );
  }

  if (
    apiVersion === "v2" &&
    (uploadState === "IN_PROGRESS" || uploadState === "UPLOAD_IN_PROGRESS")
  ) {
    return "in_progress";
  }

  return "succeeded";
}

export function assertPublishAccepted(publishResponse, apiVersion) {
  if (apiVersion === "v1") {
    const statuses = publishResponse?.status;
    if (
      Array.isArray(statuses) &&
      statuses.length > 0 &&
      !statuses.some(
        (status) => status === "OK" || String(status).startsWith("PUBLISHED"),
      )
    ) {
      throw new Error(
        `Chrome Web Store publish rejected: ${JSON.stringify(publishResponse)}`,
      );
    }
    return;
  }

  const state = publishResponse?.state;
  if (state === "REJECTED" || state === "CANCELLED") {
    throw new Error(
      `Chrome Web Store publish rejected: ${JSON.stringify(publishResponse)}`,
    );
  }
}

async function readJsonResponse(response) {
  const text = await response.text();

  if (text.length === 0) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

export async function requestJson(url, options, fetchImpl = fetch) {
  const response = await fetchImpl(url, options);
  const body = await readJsonResponse(response);

  if (!response.ok) {
    const details = JSON.stringify(body, null, 2);
    throw new Error(
      `Request failed (${response.status} ${response.statusText}): ${details}`,
    );
  }

  return body;
}

export async function getAccessToken(credentials, fetchImpl = fetch) {
  const { url, options } = buildTokenRequest(credentials);
  const tokenResponse = await requestJson(url, options, fetchImpl);

  if (!tokenResponse.access_token) {
    throw new Error("OAuth token response did not include an access token");
  }

  return tokenResponse.access_token;
}

export async function uploadPackage(
  { accessToken, apiVersion, extensionId, itemName, zipPath },
  fetchImpl = fetch,
) {
  const zipContent = await readFile(zipPath);
  const { url, options } = buildUploadRequest({
    accessToken,
    apiVersion,
    extensionId,
    itemName,
    zipContent,
  });

  return requestJson(url, options, fetchImpl);
}

export async function waitForAsyncUpload({
  accessToken,
  itemName,
  pollIntervalMs = 5000,
  maxAttempts = 24,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await sleep(pollIntervalMs);
    const { url, options } = buildFetchStatusRequest({ accessToken, itemName });
    const statusResponse = await requestJson(url, options, fetchImpl);
    const state = statusResponse?.lastAsyncUploadState;

    if (state === "SUCCEEDED") {
      return statusResponse;
    }

    if (state === "FAILED" || state === "NOT_FOUND") {
      throw new Error(
        `Chrome Web Store async upload failed: ${JSON.stringify(statusResponse)}`,
      );
    }
  }

  throw new Error(
    `Timed out waiting for Chrome Web Store async upload after ${maxAttempts} checks`,
  );
}

export async function publishItem(params, fetchImpl = fetch) {
  const { url, options } = buildPublishRequest(params);
  return requestJson(url, options, fetchImpl);
}

export async function setDeployPercentage(params, fetchImpl = fetch) {
  const { url, options } = buildSetDeployPercentageRequest(params);
  return requestJson(url, options, fetchImpl);
}

export function buildAccessCheckRequest({ accessToken, config }) {
  if (config.apiVersion === "v2") {
    return buildFetchStatusRequest({ accessToken, itemName: config.itemName });
  }
  return {
    url: `${V1_API_ROOT}/items/${encodeURIComponent(config.extensionId)}?projection=DRAFT`,
    options: {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  };
}

/** Signs in and reads the item, which proves the credentials can reach it. */
export function checkAccessEffect(config, fetchImpl = fetch) {
  return Effect.gen(function* () {
    const accessToken = yield* Effect.tryPromise({
      try: () =>
        getAccessToken(
          {
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            refreshToken: config.refreshToken,
          },
          fetchImpl,
        ),
      catch: (error) => error,
    });
    const { url, options } = buildAccessCheckRequest({ accessToken, config });
    return yield* Effect.tryPromise({
      try: (signal) => requestJson(url, { ...options, signal }, fetchImpl),
      catch: (error) => error,
    });
  });
}

/**
 * Uploads the package and publishes it. While Chrome still reviews an earlier
 * version it uploads nothing, because replacing that version would restart its
 * review. API v1 does not report the review state, so v1 always uploads.
 */
export function releaseEffect({ args, config, outputFile, fetchImpl = fetch }) {
  const step = (run) =>
    Effect.tryPromise({
      try: (signal) =>
        run((url, options) => fetchImpl(url, { ...options, signal })),
      catch: (error) => error,
    });

  return Effect.gen(function* () {
    if (config.apiVersion === "v2") {
      const item = yield* checkAccessEffect(config, fetchImpl);
      if (item?.submittedItemRevisionStatus?.state === "PENDING_REVIEW") {
        console.log(
          "::warning title=Extension not uploaded::Chrome is still reviewing an earlier version. The next release after the review uploads this one.",
        );
        if (outputFile) {
          yield* step(() => appendFile(outputFile, "in_review=true\n"));
        }
        return;
      }
    }

    const { apiVersion, extensionId, itemName } = config;
    const zipPath = args.skipBuild
      ? path.resolve(repoRoot, args.zipPath ?? DEFAULT_EXTENSION_ZIP_PATH)
      : yield* Effect.try({
          try: () => buildProductionExtensionPackage(),
          catch: (error) => error,
        });
    const zipStats = yield* step(() => stat(zipPath));
    console.log(
      `Deploying ${path.relative(repoRoot, zipPath)} (${zipStats.size} bytes) to Chrome Web Store item ${extensionId} with API ${apiVersion}`,
    );

    const accessToken = yield* step((request) =>
      getAccessToken(
        {
          clientId: config.clientId,
          clientSecret: config.clientSecret,
          refreshToken: config.refreshToken,
        },
        request,
      ),
    );
    const uploadResponse = yield* step((request) =>
      uploadPackage(
        { accessToken, apiVersion, extensionId, itemName, zipPath },
        request,
      ),
    );
    console.log(`Upload response: ${JSON.stringify(uploadResponse)}`);

    const uploadOutcome = yield* step(async () =>
      assertUploadAccepted(uploadResponse, apiVersion),
    );
    if (uploadOutcome === "in_progress") {
      const statusResponse = yield* step((request) =>
        waitForAsyncUpload({ accessToken, itemName, fetchImpl: request }),
      );
      console.log(`Async upload status: ${JSON.stringify(statusResponse)}`);
    }

    if (!args.publish) {
      console.log("Skipping publish because --no-publish was set.");
      return;
    }

    const deployPercentage = args.deployPercentage;
    const publishResponse = yield* step((request) =>
      publishItem(
        { accessToken, apiVersion, deployPercentage, extensionId, itemName },
        request,
      ),
    );
    console.log(`Publish response: ${JSON.stringify(publishResponse)}`);
    yield* step(async () => assertPublishAccepted(publishResponse, apiVersion));

    if (
      apiVersion === "v2" &&
      deployPercentage != null &&
      deployPercentage !== ""
    ) {
      const rolloutResponse = yield* step((request) =>
        setDeployPercentage(
          { accessToken, itemName, deployPercentage },
          request,
        ),
      );
      console.log(`Rollout response: ${JSON.stringify(rolloutResponse)}`);
    }
  });
}

async function main() {
  const args = parseCliArgs();
  if (args.help) {
    printHelp();
    return;
  }

  await loadLocalEnvFiles();

  const config = resolveConfig(process.env);
  if (args.deployPercentage != null && args.deployPercentage !== "") {
    validateDeployPercentage(args.deployPercentage);
  }

  if (args.checkAccess) {
    const item = await Effect.runPromise(checkAccessEffect(config));
    console.log(`Chrome Web Store access confirmed: ${JSON.stringify(item)}`);
    return;
  }

  await Effect.runPromise(
    releaseEffect({ args, config, outputFile: process.env.GITHUB_OUTPUT }),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  await main();
}

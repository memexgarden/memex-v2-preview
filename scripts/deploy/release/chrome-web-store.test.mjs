import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Effect } from "effect";
import {
  API_ROOT,
  TOKEN_URL,
  UPLOAD_ROOT,
  V1_API_ROOT,
  V1_UPLOAD_ROOT,
  assertPublishAccepted,
  assertUploadAccepted,
  buildFetchStatusRequest,
  buildPublishRequest,
  buildSetDeployPercentageRequest,
  buildTokenRequest,
  buildUploadRequest,
  checkAccessEffect,
  parseCliArgs,
  releaseEffect,
  resolveConfig,
  validateDeployPercentage,
  waitForAsyncUpload,
} from "./chrome-web-store.mjs";

const BASE_ENV = {
  CHROME_WEB_STORE_EXTENSION_ID: "abcdefghijklmnopabcdefghijklmnop",
  CHROME_WEB_STORE_CLIENT_ID: "test-oauth-client-id",
  CHROME_WEB_STORE_CLIENT_SECRET: "test-oauth-client-secret",
  CHROME_WEB_STORE_REFRESH_TOKEN: "test-oauth-refresh-token",
};

test("parseCliArgs reads flags and env defaults", () => {
  assert.deepEqual(parseCliArgs([], {}), {
    publish: false,
    checkAccess: false,
    skipBuild: false,
    zipPath: null,
    deployPercentage: null,
    help: false,
  });

  assert.deepEqual(
    parseCliArgs(
      ["--publish", "--skip-build", "--zip", "custom.zip", "--deploy-percentage", "25"],
      {},
    ),
    {
      publish: true,
      checkAccess: false,
      skipBuild: true,
      zipPath: "custom.zip",
      deployPercentage: "25",
      help: false,
    },
  );

  assert.equal(parseCliArgs(["--check-access"], {}).checkAccess, true);
  assert.equal(
    parseCliArgs(["--no-publish"], { CHROME_WEB_STORE_PUBLISH: "true" }).publish,
    false,
  );
  assert.throws(() => parseCliArgs(["--zip"], {}), /Missing value for --zip/);
  assert.throws(
    () => parseCliArgs(["--unknown"], {}),
    /Unknown argument: --unknown/,
  );
});

test("resolveConfig validates required env vars and selects API version", () => {
  assert.throws(
    () => resolveConfig({ CHROME_WEB_STORE_EXTENSION_ID: "ext-1" }),
    /CHROME_WEB_STORE_CLIENT_ID, CHROME_WEB_STORE_CLIENT_SECRET, CHROME_WEB_STORE_REFRESH_TOKEN/,
  );

  const v1Config = resolveConfig(BASE_ENV);
  assert.equal(v1Config.apiVersion, "v1");
  assert.equal(v1Config.itemName, null);

  const v2Config = resolveConfig({
    ...BASE_ENV,
    CHROME_WEB_STORE_PUBLISHER_ID: "pub-123",
  });
  assert.equal(v2Config.apiVersion, "v2");
  assert.equal(
    v2Config.itemName,
    "publishers/pub-123/items/abcdefghijklmnopabcdefghijklmnop",
  );

  assert.throws(
    () =>
      resolveConfig({
        ...BASE_ENV,
        CHROME_WEB_STORE_API_VERSION: "v2",
      }),
    /CHROME_WEB_STORE_PUBLISHER_ID is required/,
  );

  assert.throws(
    () =>
      resolveConfig({
        ...BASE_ENV,
        CHROME_WEB_STORE_API_VERSION: "v3",
      }),
    /Invalid CHROME_WEB_STORE_API_VERSION/,
  );
});

test("buildTokenRequest builds OAuth refresh token request", () => {
  const { url, options } = buildTokenRequest({
    clientId: "cid",
    clientSecret: "csec",
    refreshToken: "rtok",
  });

  assert.equal(url, TOKEN_URL);
  assert.equal(options.method, "POST");
  assert.equal(
    options.headers["Content-Type"],
    "application/x-www-form-urlencoded",
  );
  assert.equal(options.body.get("client_id"), "cid");
  assert.equal(options.body.get("client_secret"), "csec");
  assert.equal(options.body.get("refresh_token"), "rtok");
  assert.equal(options.body.get("grant_type"), "refresh_token");
});

test("buildUploadRequest builds v1 and v2 media upload requests", () => {
  const zipContent = Buffer.from("PK\x03\x04");

  const v1 = buildUploadRequest({
    accessToken: "tok",
    apiVersion: "v1",
    extensionId: "ext/1",
    itemName: null,
    zipContent,
  });
  assert.equal(v1.url, `${V1_UPLOAD_ROOT}/items/ext%2F1?uploadType=media`);
  assert.equal(v1.options.method, "PUT");
  assert.equal(v1.options.headers.Authorization, "Bearer tok");
  assert.equal(v1.options.headers["Content-Type"], "application/zip");
  assert.equal(v1.options.body, zipContent);

  const v2 = buildUploadRequest({
    accessToken: "tok",
    apiVersion: "v2",
    extensionId: "ext-1",
    itemName: "publishers/pub-1/items/ext-1",
    zipContent,
  });
  assert.equal(v2.url, `${UPLOAD_ROOT}/publishers/pub-1/items/ext-1:upload`);
  assert.equal(v2.options.method, "POST");
  assert.equal(v2.options.headers.Authorization, "Bearer tok");
  assert.equal(v2.options.headers["Content-Type"], "application/zip");
  assert.equal(v2.options.body, zipContent);
});

test("buildPublishRequest builds v1 and v2 publish requests", () => {
  const v1Default = buildPublishRequest({
    accessToken: "tok",
    apiVersion: "v1",
    deployPercentage: null,
    extensionId: "ext-1",
    itemName: null,
  });
  assert.equal(v1Default.url, `${V1_API_ROOT}/items/ext-1/publish`);
  assert.equal(v1Default.options.method, "POST");
  assert.equal(v1Default.options.body, undefined);

  const v1Staged = buildPublishRequest({
    accessToken: "tok",
    apiVersion: "v1",
    deployPercentage: "50",
    extensionId: "ext-1",
    itemName: null,
  });
  assert.equal(v1Staged.options.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(v1Staged.options.body), {
    target: "default",
    deployPercentage: "50",
  });

  const v2 = buildPublishRequest({
    accessToken: "tok",
    apiVersion: "v2",
    deployPercentage: "50",
    extensionId: "ext-1",
    itemName: "publishers/pub-1/items/ext-1",
  });
  assert.equal(v2.url, `${API_ROOT}/publishers/pub-1/items/ext-1:publish`);
  assert.equal(v2.options.method, "POST");
  assert.equal(v2.options.body, undefined);
});

test("buildSetDeployPercentageRequest and buildFetchStatusRequest target v2 endpoints", () => {
  const rollout = buildSetDeployPercentageRequest({
    accessToken: "tok",
    itemName: "publishers/pub-1/items/ext-1",
    deployPercentage: "20",
  });
  assert.equal(
    rollout.url,
    `${API_ROOT}/publishers/pub-1/items/ext-1:setPublishedDeployPercentage`,
  );
  assert.equal(rollout.options.method, "POST");
  assert.deepEqual(JSON.parse(rollout.options.body), { deployPercentage: 20 });

  const status = buildFetchStatusRequest({
    accessToken: "tok",
    itemName: "publishers/pub-1/items/ext-1",
  });
  assert.equal(status.url, `${API_ROOT}/publishers/pub-1/items/ext-1:fetchStatus`);
  assert.equal(status.options.method, "GET");
  assert.equal(status.options.headers.Authorization, "Bearer tok");

  assert.throws(() => validateDeployPercentage("0"), /from 1 to 100/);
  assert.throws(() => validateDeployPercentage("101"), /from 1 to 100/);
  assert.throws(() => validateDeployPercentage("abc"), /from 1 to 100/);
});

test("assertUploadAccepted and assertPublishAccepted catch store rejections", () => {
  assert.equal(
    assertUploadAccepted({ uploadState: "SUCCESS" }, "v1"),
    "succeeded",
  );
  assert.throws(
    () =>
      assertUploadAccepted(
        {
          uploadState: "FAILURE",
          itemError: [{ error_code: "PKG_INVALID_VERSION_NUMBER" }],
        },
        "v1",
      ),
    /Chrome Web Store upload failed/,
  );

  assert.equal(
    assertUploadAccepted({ uploadState: "SUCCEEDED" }, "v2"),
    "succeeded",
  );
  assert.equal(
    assertUploadAccepted({ uploadState: "IN_PROGRESS" }, "v2"),
    "in_progress",
  );
  assert.throws(
    () => assertUploadAccepted({ uploadState: "FAILED" }, "v2"),
    /Chrome Web Store upload failed/,
  );

  assert.doesNotThrow(() => assertPublishAccepted({ status: ["OK"] }, "v1"));
  assert.doesNotThrow(() =>
    assertPublishAccepted({ status: ["PUBLISHED_WITH_FRICTION"] }, "v1"),
  );
  assert.throws(
    () => assertPublishAccepted({ status: ["ITEM_NOT_UPDATABLE"] }, "v1"),
    /Chrome Web Store publish rejected/,
  );

  assert.doesNotThrow(() =>
    assertPublishAccepted({ state: "PENDING_REVIEW" }, "v2"),
  );
  assert.throws(
    () => assertPublishAccepted({ state: "REJECTED" }, "v2"),
    /Chrome Web Store publish rejected/,
  );
});

test("waitForAsyncUpload polls v2 fetchStatus without network until terminal state", async () => {
  const responses = [
    { lastAsyncUploadState: "IN_PROGRESS" },
    { lastAsyncUploadState: "SUCCEEDED" },
  ];
  const seenUrls = [];
  const fakeFetch = async (url) => {
    seenUrls.push(url);
    const body = responses.shift();
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => JSON.stringify(body),
    };
  };

  const finalStatus = await waitForAsyncUpload({
    accessToken: "tok",
    itemName: "publishers/pub-1/items/ext-1",
    pollIntervalMs: 0,
    maxAttempts: 3,
    fetchImpl: fakeFetch,
    sleep: async () => {},
  });

  assert.equal(finalStatus.lastAsyncUploadState, "SUCCEEDED");
  assert.equal(seenUrls.length, 2);
  assert.equal(
    seenUrls[0],
    `${API_ROOT}/publishers/pub-1/items/ext-1:fetchStatus`,
  );

  await assert.rejects(
    () =>
      waitForAsyncUpload({
        accessToken: "tok",
        itemName: "publishers/pub-1/items/ext-1",
        pollIntervalMs: 0,
        maxAttempts: 2,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          statusText: "OK",
          text: async () => JSON.stringify({ lastAsyncUploadState: "FAILED" }),
        }),
        sleep: async () => {},
      }),
    /Chrome Web Store async upload failed/,
  );
});

test("checkAccessEffect signs in and reads the item without uploading", async () => {
  const calls = [];
  const fakeFetch = async (url, options) => {
    calls.push({ url, method: options.method });
    const body = url === TOKEN_URL ? { access_token: "tok" } : { id: "ext-1" };
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () => JSON.stringify(body),
    };
  };
  const v2 = resolveConfig({
    ...BASE_ENV,
    CHROME_WEB_STORE_PUBLISHER_ID: "pub-1",
  });
  const v1 = resolveConfig(BASE_ENV);

  assert.deepEqual(await Effect.runPromise(checkAccessEffect(v2, fakeFetch)), {
    id: "ext-1",
  });
  await Effect.runPromise(checkAccessEffect(v1, fakeFetch));

  assert.deepEqual(calls, [
    { url: TOKEN_URL, method: "POST" },
    { url: `${API_ROOT}/${v2.itemName}:fetchStatus`, method: "GET" },
    { url: TOKEN_URL, method: "POST" },
    {
      url: `${V1_API_ROOT}/items/${BASE_ENV.CHROME_WEB_STORE_EXTENSION_ID}?projection=DRAFT`,
      method: "GET",
    },
  ]);
});

test("releaseEffect uploads and publishes unless a version is in review", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "chrome-web-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  t.mock.method(console, "log", () => {});
  const zipPath = path.join(directory, "extension.zip");
  await writeFile(zipPath, "zip");

  async function release(submittedState, env) {
    const outputFile = path.join(directory, "output");
    await writeFile(outputFile, "");
    const calls = [];
    await Effect.runPromise(
      releaseEffect({
        args: parseCliArgs(["--publish", "--skip-build", "--zip", zipPath], {}),
        config: resolveConfig({ ...BASE_ENV, ...env }),
        outputFile,
        fetchImpl: async (url, { signal }) => {
          assert.ok(signal instanceof AbortSignal || url === TOKEN_URL);
          const body = {
            access_token: "tok",
            uploadState: url.includes("upload") ? "SUCCEEDED" : undefined,
            state: "PENDING_REVIEW",
            status: ["OK"],
            submittedItemRevisionStatus: submittedState && {
              state: submittedState,
            },
          };
          calls.push(/[:/](upload|publish)\b/.exec(url)?.[1] ?? "read");
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            text: async () => JSON.stringify(body),
          };
        },
      }),
    );
    return {
      writes: calls.filter((call) => call !== "read"),
      output: await readFile(outputFile, "utf8"),
    };
  }

  const v2 = { CHROME_WEB_STORE_PUBLISHER_ID: "pub-1" };
  const released = { writes: ["upload", "publish"], output: "" };
  assert.deepEqual(await release("PENDING_REVIEW", v2), {
    writes: [],
    output: "in_review=true\n",
  });
  assert.deepEqual(await release("REJECTED", v2), released);
  assert.deepEqual(await release(undefined, v2), released);
  assert.deepEqual(await release("PENDING_REVIEW", {}), released);
});

import { expect, it, onTestFinished } from "vitest";
import { Effect } from "effect";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { createProviderCredentials } from "../../core/live/create-provider-credentials";
import { createFakeBackend } from "../../core/live/test-fake-backend";
import { XCredentialSetupService } from "../../twitter/services/x-credential-setup-service";
import { XDeveloperCredentialStorage } from "../../twitter/storage/x-developer-credential-storage";
import { generateTestApiKey } from "../../core/tests/test-app-paths";
import { sealTestXCredentials } from "../../twitter/utils/test-seal-x-credentials";

async function connect(backend: TestBackend, apiKey: string) {
  const client = new Client({ name: "memex-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(
      new URL(`${backend.stack.baseUrl}/api/mcp`),
      { requestInit: { headers: { "x-api-key": apiKey } } },
    ),
  );
  onTestFinished(() => client.close());
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [{ text }] = result.content as { text: string }[];
    return {
      isError: result.isError === true,
      text,
      data: result.structuredContent as Record<string, unknown> | undefined,
    };
  };
  return { client, call };
}

const paths = (value: unknown) =>
  (value as { path: string }[]).map(({ path }) => path);

it("lets an MCP client look around, change and read data with two tools", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const { client, call } = await connect(
    backend,
    await generateTestApiKey(user),
  );

  const { tools } = await client.listTools();
  const gateways = tools.filter(({ name }) => /^(read|write)$/.test(name));
  expect(
    gateways.map(({ name, annotations }) => [name, annotations?.readOnlyHint]),
  ).toEqual([
    ["read", true],
    ["write", false],
  ]);
  expect(tools.map(({ name }) => name).join()).not.toContain("_action");

  const { sections } = (await call("read")).data!;
  expect(paths(sections)).toEqual([
    "library",
    "notes",
    "tags",
    "views",
    "billing",
    "x.credentials",
  ]);
  const { actions } = (await call("read", { path: "tags" })).data!;
  expect(paths(actions)).toContain("tags.create");
  expect((await call("read", { path: "tags.create" })).data).toMatchObject({
    tool: "write",
    input: "{ name: string }",
  });

  const wrongInput = await call("write", { path: "tags.create", input: {} });
  expect(wrongInput.isError).toBe(true);
  expect(wrongInput.text).toContain("name is required");
  expect(wrongInput.text).toContain("Details of tags.create:");
  const wrongTool = await call("read", {
    path: "tags.create",
    input: { name: "Reading" },
  });
  expect(wrongTool.isError).toBe(true);
  expect(wrongTool.text).toContain("runs through the write tool, not read");

  const search = { path: "tags.search", input: { query: "Reading" } };
  expect((await call("read", search)).data).toMatchObject({
    output: { tagNames: [] },
  });
  const created = await call("write", {
    path: "tags.create",
    input: { name: "Reading" },
  });
  expect(created.isError, created.text).toBe(false);
  expect((await call("read", search)).data).toMatchObject({
    status: "completed",
    output: { tagNames: ["Reading"] },
  });
});

it("offers sharing only to a user with the feature flag", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const plain = await backend.createUser();
  const beta = await backend.createUser();
  const betaKey = await generateTestApiKey(beta);
  await backend.db.query(
    `update public.user_profiles
        set beta_channel = true,
            settings = jsonb_set(coalesce(settings, '{}'), '{featureFlags}',
              '{"sharingViews": true}')
      where id = $1`,
    [beta.id],
  );
  const list = { path: "sharing.list_links", input: {} };

  const without = await connect(backend, await generateTestApiKey(plain));
  expect(await without.call("read", list)).toMatchObject({
    isError: true,
    text: expect.stringContaining("is available"),
  });

  const withFlag = await connect(backend, betaKey);
  const { sections } = (await withFlag.call("read")).data!;
  expect(paths(sections)).toContain("sharing");
  expect((await withFlag.call("read", list)).data).toMatchObject({
    output: { links: [] },
  });
});

it("lets an MCP client set up own X keys without a browser session", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const apiKey = await generateTestApiKey(await backend.createUser());
  const { call } = await connect(backend, apiKey);

  const status = await call("read", {
    path: "x.credentials.status",
    input: {},
  });
  expect(status.data, status.text).toMatchObject({
    output: { credential: { configured: false, configuredFields: [] } },
  });

  const prepared = await call("write", {
    path: "x.credentials.prepare",
    input: {},
  });
  expect(prepared.data, prepared.text).toMatchObject({
    output: {
      setupToken: expect.any(String),
      publicKey: expect.any(String),
      requiredFields: expect.arrayContaining(["apiKey", "accessToken"]),
    },
  });

  const setup = prepared.data!.output as {
    setupToken: string;
    publicKey: string;
  };
  const plaintext = await call("write", {
    path: "x.credentials.save",
    input: {
      setupToken: setup.setupToken,
      encryptedCredentials: { apiKey: "not-encrypted" },
    },
  });
  expect(plaintext.isError).toBe(true);
  expect(plaintext.text).toContain("Never send plaintext X keys through MCP");

  // The server can only see the missing fields after it decrypts the input.
  // Four fields would make it call X.
  const incomplete = await call("write", {
    path: "x.credentials.save",
    input: await sealTestXCredentials(setup, { apiKey: "only-one-field" }),
  });
  expect(incomplete.isError).toBe(true);
  expect(incomplete.text).toContain("The encrypted payload must contain");

  // The same key gets no access outside the MCP server.
  const direct = await fetch(
    `${backend.stack.baseUrl}/api/v1/functions/execute-action`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey },
      body: JSON.stringify({ actionId: "x.credentials.status", input: {} }),
    },
  );
  expect(direct.status).toBe(401);
});

it("stores X keys that X accepts and shows an MCP client only their status", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const other = await backend.createUser();
  const encryptionKey = Buffer.from(
    crypto.getRandomValues(new Uint8Array(32)),
  ).toString("base64");
  const storage = new XDeveloperCredentialStorage({
    credentials: createProviderCredentials({
      db: backend.serviceClient,
      crypto: new ProviderCredentialCryptoService({
        encryptionKey,
        encryptionKeyName: "test key",
      }),
      provider: "x",
      createKeyHint: () => null,
    }),
  });
  // The test server cannot reach X. Only the two calls to X are replaced; the
  // encryption, the validation, the storage and the database are the real ones.
  const { workflows, request } = createFakeBackend({
    storage: { twitterCredentials: storage },
    services: {
      xCredentialSetup: new XCredentialSetupService({ encryptionKey }),
      xOwnKeys: {
        requestAppBearerToken: async () => "app-token",
        getAuthenticatedAccount: async () => ({ xUserId: "1", username: "a" }),
      },
    },
  });
  const requestOf = (userId: string) =>
    request({
      userId,
      createXOwnKeysSyncWorkflow: () => ({
        beforeOwnKeysChange: async () => {},
        afterOwnKeysChange: async () => {},
      }),
    });
  const { credentialSetup } = workflows.twitterWorkflow;
  const keys = {
    apiKey: "test-api-key",
    apiKeySecret: "test-api-key-secret",
    accessToken: "test-access-token",
    accessTokenSecret: "test-access-token-secret",
  };
  const sealed = await sealTestXCredentials(
    await Effect.runPromise(credentialSetup.prepare({}, user.id)),
    keys,
  );

  await expect(
    Effect.runPromise(credentialSetup.save(sealed, requestOf(other.id))),
  ).rejects.toThrow("Invalid or expired encrypted X credential setup");
  await Effect.runPromise(credentialSetup.save(sealed, requestOf(user.id)));

  expect(
    (await storage.getCredentialsForDispatch(user.id)).credentials,
  ).toEqual(expect.objectContaining(keys));
  const { rows } = await backend.db.query(
    "select * from public.model_provider_credentials where user_id = any($1)",
    [[user.id, other.id]],
  );
  expect(rows.map((row) => row.user_id)).toEqual([user.id]);

  const { call } = await connect(backend, await generateTestApiKey(user));
  const status = await call("read", {
    path: "x.credentials.status",
    input: {},
  });
  expect(status.data, status.text).toMatchObject({
    output: {
      credential: {
        configured: true,
        valid: true,
        configuredFields: Object.keys(keys),
      },
    },
  });
  for (const secret of Object.values(keys)) {
    expect(JSON.stringify(rows)).not.toContain(secret);
    expect(status.text).not.toContain(secret);
  }
});

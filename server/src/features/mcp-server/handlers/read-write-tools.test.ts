import { expect, it, onTestFinished } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { generateTestApiKey } from "../../core/tests/test-app-paths";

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

/** Encrypts as the setup-x-credentials skill tells an agent to do. */
async function seal(
  setup: { setupToken: string; publicKey: string },
  credentials: Record<string, string>,
) {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const encode = (data: ArrayBuffer | Uint8Array) =>
    Buffer.from(data as Uint8Array).toString("base64");
  const sender = await crypto.subtle.generateKey(curve, true, ["deriveKey"]);
  const receiver = await crypto.subtle.importKey(
    "spki",
    Buffer.from(setup.publicKey, "base64"),
    curve,
    false,
    [],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "ECDH", public: receiver },
    sender.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(setup.setupToken);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    new TextEncoder().encode(JSON.stringify(credentials)),
  );
  return {
    setupToken: setup.setupToken,
    encryptedCredentials: {
      publicKey: encode(
        await crypto.subtle.exportKey("spki", sender.publicKey),
      ),
      iv: encode(iv),
      ciphertext: encode(ciphertext),
    },
  };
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
    input: await seal(setup, { apiKey: "only-one-field" }),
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

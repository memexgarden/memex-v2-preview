import { describe, expect, it } from "vitest";
import {
  attachChatgptLogin,
  attachSubscriptionLogin,
  getLoginSubjects,
} from "./login-accounts";

type Attach = typeof attachSubscriptionLogin;
type Deps = Parameters<typeof attachChatgptLogin>[0] & Parameters<Attach>[0];
type Connection = Awaited<
  ReturnType<Deps["storage"]["listConnections"]>
>[number];

const login = {
  userId: "user-1",
  identity: { email: "person@login.test", emailVerified: true },
  credential: "secret",
};
const claude = { ...login, provider: "claude", displayName: "Claude" } as const;

function setup(
  options: { existing?: Partial<Connection>[]; updateError?: Error } = {},
) {
  const calls: [name: string, value: unknown][] = [];
  const connection = { id: "connection-1" } as Connection;
  const deps = {
    capabilities: (provider: string) => ({ provider }),
    onConnected: (connected: Connection) =>
      calls.push(["connected", connected.id]),
    storage: {
      listConnections: async () => options.existing ?? [],
      createConnection: async (params: unknown) => {
        calls.push(["create", params]);
        return connection;
      },
      connectCodexSubscription: async (params: unknown) => {
        calls.push(["connectCodex", params]);
        return connection;
      },
    },
    authAdmin: {
      updateUserById: async (userId: string, params: unknown) => {
        calls.push(["update", [userId, params]]);
        return { data: {}, error: options.updateError ?? null };
      },
    },
  } as unknown as Deps;
  return { deps, calls };
}

const contactUpdate = [
  "update",
  [
    "user-1",
    {
      user_metadata: {
        contact_email: "person@login.test",
        contact_email_verified: true,
      },
    },
  ],
];

describe("getLoginSubjects", () => {
  const authAdmin = (result: unknown) =>
    ({ getUserById: async () => result }) as unknown as Parameters<
      typeof getLoginSubjects
    >[0];

  it("reads the subjects of one login provider only", async () => {
    const identities = [
      { provider: "custom:one", identity_data: { sub: "a" } },
      { provider: "custom:two", identity_data: { sub: "b" } },
      { provider: "custom:one", identity_data: { sub: "" } },
      { provider: "custom:one" },
    ];
    expect(
      await getLoginSubjects(
        authAdmin({ data: { user: { identities } }, error: null }),
        "user-1",
        "custom:one",
      ),
    ).toEqual(new Set(["a"]));
  });

  it("fails when the account cannot be read", async () => {
    const error = new Error("auth is down");
    await expect(
      getLoginSubjects(authAdmin({ data: {}, error }), "user-1", "custom:one"),
    ).rejects.toBe(error);
  });
});

describe("attachChatgptLogin", () => {
  it("connects the account, starts its models, then saves the contact", async () => {
    const { deps, calls } = setup();
    await attachChatgptLogin(deps, login);
    expect(calls).toEqual([
      [
        "connectCodex",
        {
          userId: "user-1",
          displayName: "ChatGPT",
          credential: "secret",
          capabilities: { provider: "codex" },
        },
      ],
      ["connected", "connection-1"],
      contactUpdate,
    ]);
  });
});

describe("attachSubscriptionLogin", () => {
  it("connects the account, starts its models, then saves the contact", async () => {
    const { deps, calls } = setup();
    await attachSubscriptionLogin(deps, claude);
    expect(calls).toEqual([
      [
        "create",
        {
          userId: "user-1",
          provider: "claude",
          authMode: "subscription",
          displayName: "Claude",
          credential: "secret",
          capabilities: { provider: "claude" },
        },
      ],
      ["connected", "connection-1"],
      contactUpdate,
    ]);
  });

  it("keeps a connected subscription and still saves the contact", async () => {
    const { deps, calls } = setup({
      existing: [
        { provider: "claude", authMode: "subscription", status: "connected" },
      ],
    });
    await attachSubscriptionLogin(deps, claude);
    expect(calls).toEqual([contactUpdate]);
  });

  it.each<Partial<Connection>>([
    { provider: "grok", authMode: "subscription", status: "connected" },
    { provider: "claude", authMode: "api_key", status: "connected" },
    { provider: "claude", authMode: "subscription", status: "revoked" },
  ])("connects next to %o", async (existing) => {
    const { deps, calls } = setup({ existing: [existing] });
    await attachSubscriptionLogin(deps, claude);
    expect(calls.map(([name]) => name)).toEqual([
      "create",
      "connected",
      "update",
    ]);
  });

  it("fails when the contact cannot be saved", async () => {
    const updateError = new Error("auth is down");
    const { deps } = setup({ updateError });
    await expect(attachSubscriptionLogin(deps, claude)).rejects.toBe(
      updateError,
    );
  });
});

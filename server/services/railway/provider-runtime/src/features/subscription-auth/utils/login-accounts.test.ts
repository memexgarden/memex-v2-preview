import { describe, expect, it } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import {
  connectChatgptLogin,
  connectSubscriptionLogin,
  getLoginSubjects,
  saveLoginContact,
} from "./login-accounts";
import { Effect } from "effect";

type Deps = Parameters<typeof connectChatgptLogin>[0] &
  Parameters<typeof connectSubscriptionLogin>[0] & {
    authAdmin: Parameters<typeof saveLoginContact>[0];
  };
type Connection = Effect.Success<
  ReturnType<Deps["storage"]["listConnections"]>
>[number];

const login = { userId: "user-1", credential: "secret" };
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
      listConnections: () => Effect.succeed(options.existing ?? []),
      createConnection: (params: unknown) =>
        Effect.sync(() => {
          calls.push(["create", params]);
          return connection;
        }),
      connectCodexSubscription: (params: unknown) =>
        Effect.sync(() => {
          calls.push(["connectCodex", params]);
          return connection;
        }),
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
      await runRuntimeEffect(
        getLoginSubjects(
          authAdmin({ data: { user: { identities } }, error: null }),
          "user-1",
          "custom:one",
        ),
      ),
    ).toEqual(new Set(["a"]));
  });

  it("fails when the account cannot be read", async () => {
    const error = new Error("auth is down");
    await expect(
      runRuntimeEffect(
        getLoginSubjects(
          authAdmin({ data: {}, error }),
          "user-1",
          "custom:one",
        ),
      ),
    ).rejects.toBe(error);
  });
});

describe("connectChatgptLogin", () => {
  it("connects the account, then starts its models", async () => {
    const { deps, calls } = setup();
    await runRuntimeEffect(connectChatgptLogin(deps, { ...login, save: {} }));
    expect(calls).toEqual([
      [
        "connectCodex",
        {
          userId: "user-1",
          displayName: "ChatGPT",
          credential: "secret",
          capabilities: { provider: "codex" },
          onSave: expect.any(Function),
        },
      ],
      ["connected", "connection-1"],
    ]);
  });
});

describe("connectSubscriptionLogin", () => {
  it("connects the account, then starts its models", async () => {
    const { deps, calls } = setup();
    await runRuntimeEffect(
      connectSubscriptionLogin(deps, { ...claude, save: {} }),
    );
    expect(calls).toEqual([
      [
        "create",
        {
          id: expect.any(String),
          userId: "user-1",
          provider: "claude",
          authMode: "subscription",
          displayName: "Claude",
          credential: "secret",
          capabilities: { provider: "claude" },
        },
      ],
      ["connected", "connection-1"],
    ]);
  });

  it("keeps a connected subscription", async () => {
    const { deps, calls } = setup({
      existing: [
        { provider: "claude", authMode: "subscription", status: "connected" },
      ],
    });
    await runRuntimeEffect(
      connectSubscriptionLogin(deps, { ...claude, save: {} }),
    );
    expect(calls).toEqual([]);
  });

  it.each<Partial<Connection>>([
    { provider: "grok", authMode: "subscription", status: "connected" },
    { provider: "claude", authMode: "api_key", status: "connected" },
    { provider: "claude", authMode: "subscription", status: "revoked" },
  ])("connects next to %o", async (existing) => {
    const { deps, calls } = setup({ existing: [existing] });
    await runRuntimeEffect(
      connectSubscriptionLogin(deps, { ...claude, save: {} }),
    );
    expect(calls.map(([name]) => name)).toEqual(["create", "connected"]);
  });
});

describe("saveLoginContact", () => {
  const identity = { email: "person@login.test", emailVerified: true };

  it("saves the email of the login account", async () => {
    const { deps, calls } = setup();
    await runRuntimeEffect(
      saveLoginContact(deps.authAdmin, "user-1", identity),
    );
    expect(calls).toEqual([contactUpdate]);
  });

  it("fails when the contact cannot be saved", async () => {
    const updateError = new Error("auth is down");
    const { deps } = setup({ updateError });
    await expect(
      runRuntimeEffect(saveLoginContact(deps.authAdmin, "user-1", identity)),
    ).rejects.toBe(updateError);
  });
});

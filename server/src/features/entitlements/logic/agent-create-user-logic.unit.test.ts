import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { AgentCreateUserLogic } from "./agent-create-user-logic";

type Deps = ConstructorParameters<typeof AgentCreateUserLogic>[0];

it("finishes an account that Auth is making when its caller leaves", async () => {
  const caller = new AbortController();
  const createUser = vi.fn(async () => {
    caller.abort();
    return { user: { id: "user-1", email: "agent@example.com" } };
  });
  const initializeUser = vi.fn(async () => undefined);
  const ensureMcpApiKey = vi.fn(() => Effect.succeed("api-key"));
  const authAdmin = {
    listUsers: async () => ({ users: [], page: 1, totalPages: 1 }),
    createUser,
  } as unknown as Deps["services"]["authAdmin"];
  const logic = new AgentCreateUserLogic({
    storage: {},
    services: { authAdmin },
    users: {
      getUserByEmail: async () => null,
      getUserEffect: () => Effect.succeed(null),
      updateUser: vi.fn(),
    },
    getServerTimestamp: () => 0,
    initializeUser,
    ensureMcpApiKey,
  });

  await Effect.runPromiseExit(
    logic.create({ targetUserEmail: "agent@example.com" }),
    { signal: caller.signal },
  );

  expect(createUser).toHaveBeenCalledOnce();
  expect(initializeUser).toHaveBeenCalledOnce();
  expect(ensureMcpApiKey).toHaveBeenCalledExactlyOnceWith("user-1");
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Effect } from "effect";
import { TwitterBotUserLogic } from "./twitter-bot-user-logic";

type UserDeps = ConstructorParameters<typeof TwitterBotUserLogic>[0];

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** The new profile becomes visible only after `missingProfileLoads` loads. */
function createUserLogic(options: { missingProfileLoads: number }) {
  const steps: string[] = [];
  let profileLoads = 0;
  let finishSignUp = () => {};
  const logic = new TwitterBotUserLogic({
    functionsTestMode: false,
    initializeUser: async () => {
      steps.push("initialize");
      return {} as never;
    },
    services: {
      authAdmin: {
        listUsers: async ({ page }: { page: number }) => {
          steps.push(`list ${page}`);
          return {
            users: page === 1 ? Array.from({ length: 200 }, () => ({})) : [],
            error: null,
          };
        },
        createUser: ({ email }: { email: string }) =>
          new Promise((resolve) => {
            steps.push("create");
            finishSignUp = () =>
              resolve({ user: { id: "user-1", email }, error: null });
          }),
      },
    } as unknown as UserDeps["services"],
    storage: {
      user: {
        getUserByTwitterUserId: async () => null,
        updateUser: async () => {
          steps.push("set identity");
        },
        getUserWithPublicProfile: async (id: string) => {
          profileLoads += 1;
          return profileLoads > options.missingProfileLoads ? { id } : null;
        },
      },
    } as unknown as UserDeps["storage"],
  });
  return {
    logic,
    steps,
    finishSignUp: () => finishSignUp(),
    profileLoads: () => profileLoads,
  };
}

const identity = { twitterUserId: "42", twitterHandle: "author" };
const creationSteps = [
  "list 1",
  "list 2",
  "create",
  "initialize",
  "set identity",
];

it("waits until the profile of the new account is visible", async () => {
  const { logic, steps, finishSignUp, profileLoads } = createUserLogic({
    missingProfileLoads: 2,
  });
  const user = Effect.runPromise(logic.getOrCreate(identity));
  await vi.advanceTimersByTimeAsync(0);
  finishSignUp();

  await vi.advanceTimersByTimeAsync(99);
  expect(profileLoads()).toBe(2);
  await vi.advanceTimersByTimeAsync(1);

  expect(await user).toEqual({ id: "user-1" });
  expect(steps).toEqual(creationSteps);
});

it("gives a started account its X identity, also when the caller stops", async () => {
  const { logic, steps, finishSignUp, profileLoads } = createUserLogic({
    missingProfileLoads: Number.POSITIVE_INFINITY,
  });
  const caller = new AbortController();
  const settled = Effect.runPromise(logic.getOrCreate(identity), {
    signal: caller.signal,
  }).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  expect(steps.at(-1)).toBe("create");

  caller.abort();
  finishSignUp();
  await settled;

  expect(steps).toEqual(creationSteps);
  expect(profileLoads()).toBe(0);
});

it("updates the changed handle of a known X account and never adopts by handle", async () => {
  const account = {
    id: "user-1",
    twitterUserId: "42",
    twitterHandle: "old",
    email: "42@twitter-bot.memex.garden",
  };
  const updates: unknown[] = [];
  const logic = new TwitterBotUserLogic({
    storage: {
      user: {
        getUserByTwitterUserId: async (id: string) =>
          id === "42" ? account : null,
        updateUser: async (id: string, update: object) => {
          updates.push({ id, update });
          Object.assign(account, update);
        },
        getUserWithPublicProfile: async () => account,
      },
    },
  } as unknown as UserDeps);
  const resolve = (twitterUserId: string) =>
    Effect.runPromise(
      logic.resolveExisting({ twitterUserId, twitterHandle: "author" }),
    );

  expect(await resolve("43")).toBeNull();
  expect(updates).toEqual([]);

  const expected = {
    twitterHandle: "author",
    isTwitterBotPlaceholder: true,
  };
  expect(await resolve("42")).toMatchObject({ id: "user-1", ...expected });
  await resolve("42");
  expect(updates).toEqual([
    { id: "user-1", update: expect.objectContaining(expected) },
  ]);
});

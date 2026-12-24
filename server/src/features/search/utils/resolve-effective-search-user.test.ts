import { Effect } from "effect";
import { expect, it } from "vitest";
import { TwitterBotDashboardViewerLogic } from "../../twitter-bot/logic/twitter-bot-dashboard-viewer-logic";
import { resolveEffectiveSearchUser } from "./resolve-effective-search-user";

type ViewerDeps = ConstructorParameters<
  typeof TwitterBotDashboardViewerLogic
>[0];
type SearchDeps = Parameters<typeof resolveEffectiveSearchUser>[0]["deps"];

const savedProfile = {
  id: "profile-1",
  external_id: "42",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  metadata: {},
};

function createSearch(accounts: Array<Record<string, unknown>>) {
  const savedProfileOwners: string[] = [];
  const viewer = new TwitterBotDashboardViewerLogic({
    storage: {
      user: { getUsersByTwitterHandle: async () => accounts },
      twitterBot: {
        findTwitterProfileContentEntity: (handle: string) =>
          Effect.succeed(handle === "known" ? savedProfile : null),
      },
      pageInteractions: {
        saveContentEntity: async ({ userId }: { userId: string }) => {
          savedProfileOwners.push(userId);
          return { contentEntityId: "profile-2" };
        },
      },
    } as unknown as ViewerDeps["storage"],
    getTwitterProfileData: async () =>
      ({ author_handle: "new" }) as Awaited<
        ReturnType<ViewerDeps["getTwitterProfileData"]>
      >,
  });
  const deps = {
    userId: "caller",
    getApiUrl: () => "https://api.example",
    searchRuntimeWorkflow: { resolveLandingDemoOwnerUserId: () => null },
    twitterBotWorkflow: {
      resolveDashboardViewer: viewer.execute.bind(viewer),
    },
  } as unknown as SearchDeps;
  return {
    savedProfileOwners,
    resolve: (twitterBotDashboardTid: string) =>
      resolveEffectiveSearchUser({ deps, twitterBotDashboardTid }),
  };
}

it("searches the library of an X bot account that nobody claimed", async () => {
  const search = createSearch([
    {
      id: "bot-user",
      twitterHandle: "Known",
      email: "42@twitter-bot.memex.garden",
    },
  ]);

  expect(await search.resolve("@known")).toEqual({
    effectiveUserId: "bot-user",
    isTwitterBotPreview: true,
    twitterHandle: "known",
  });
  expect(search.savedProfileOwners).toEqual([]);
});

it("saves the missing X profile of the account one time", async () => {
  const search = createSearch([
    { id: "bot-user", twitterHandle: "new", isTwitterBotPlaceholder: true },
  ]);

  expect(await search.resolve("new")).toMatchObject({
    effectiveUserId: "bot-user",
  });
  expect(search.savedProfileOwners).toEqual(["bot-user"]);
});

it.each([
  {
    name: "claimed",
    accounts: [
      { id: "owner", twitterHandle: "known", email: "owner@example.com" },
    ],
  },
  { name: "unknown", accounts: [] },
])("gives no library for a handle that is $name", async ({ accounts }) => {
  expect(await createSearch(accounts).resolve("known")).toEqual({
    effectiveUserId: null,
    isTwitterBotPreview: false,
  });
});

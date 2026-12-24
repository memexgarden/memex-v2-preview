import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { SaveContentFunctionInput } from "@app/common/features/page-interactions/handlers/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { InstagramInteractionLogic } from "@/features/instagram/ui/instagram-interaction-logic";
import { TwitterInteractionLogic } from "@/features/twitter/ui/logic";
import { setupContentScriptTestServices } from "./test-content-script-services";

// Real posts. The TikTok, X, Instagram and Facebook ones have recorded fixtures.
const ARXIV_PDF = "https://arxiv.org/pdf/2401.00001";
const FACEBOOK_REEL = "https://www.facebook.com/reel/1352911250208040";
const INSTAGRAM_POST = "https://www.instagram.com/p/DaOJhJIklSi";
const X_POST = "https://x.com/BecomingCritter/status/2042103586167955910";
const TIKTOK_VIDEO =
  "https://www.tiktok.com/@chrisdoesgtm/video/7603570874620382478";

const REEL_PAGE = `
  <main>
    <div>
      <div role="button" aria-label="Like"></div>
      <div role="button" aria-label="React"></div>
    </div>
    <video></video>
  </main>`;
const TIKTOK_FEED = `
  <article data-e2e="recommend-list-item-container">
    <div data-more-menu-item-id="7603570874620382478"></div>
    <a data-e2e="video-author-avatar" href="/@chrisdoesgtm">chrisdoesgtm</a>
    <button data-e2e="like-icon">Like</button>
  </article>`;
const TIKTOK_MENU = `
  <div class="TUXPopover-content context-menu TUXMenu">
    <a class="link-a11y-focus" href="${TIKTOK_VIDEO}">Video</a>
  </div>`;

const arxivPage = {
  url: "https://arxiv.org/abs/2401.00001",
  html: '<ul><li><a class="abs-button download-pdf" href="/pdf/2401.00001">View PDF</a></li></ul>',
};

const DOM_CLASSES = [
  "Element",
  "HTMLElement",
  "HTMLAnchorElement",
  "MutationObserver",
] as const;

/**
 * The site scripts with the real background and database. Only the save
 * function of the server is a double. It stores the post when it answers.
 */
async function setup({ url, html = "" }: { url: string; html?: string }) {
  const app = await setupSharedReadApp();
  const { sql, cloud, bgModules, modules, webExtAPIs } = app;
  const userId = app.first.user.id;
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL(url);
  for (const name of DOM_CLASSES) vi.stubGlobal(name, page[name]);
  document.body.innerHTML = html;

  const answer = Promise.withResolvers<void>();
  const requests: SaveContentFunctionInput[] = [];
  const requested = Promise.withResolvers<void>();
  cloud.setMockResponse(
    "save-content-entity",
    async (input: SaveContentFunctionInput) => {
      requests.push(input);
      requested.resolve();
      await answer.promise;
      if (!("data" in input)) throw new Error("Expected one post");
      const { rows } = await sql.query<{ id: string }>(
        "insert into public.content_entities (type, external_id, metadata) values ('web', $1, $2::jsonb) returning id",
        [crypto.randomUUID(), JSON.stringify(input.data)],
      );
      const contentId = rows[0].id;
      const library = await sql.query<{ id: string }>(
        "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web') returning id",
        [userId, contentId],
      );
      const tagIds = input.tag_ids ?? [];
      for (const tagId of tagIds)
        await sql.query(
          "insert into public.user_content_entity_tags (user_library_id, tag_id, user_id, content_entity_id) values ($1, $2, $3, $4)",
          [library.rows[0].id, tagId, userId, contentId],
        );
      if (input.responseMode === "receipt") {
        const request = await sql.query<{ id: string }>(
          `insert into public.content_processing_requests
             (user_id, source, original_payload, overall_status, fetch_status)
           values ($1, 'save-content-entity', $2::jsonb, 'queued', 'pending') returning id`,
          [userId, JSON.stringify(input)],
        );
        return { ok: true, processingRequestId: request.rows[0].id };
      }
      const entity = {
        ...input.data,
        id: contentId,
        type: "web",
        created_at: 1,
        updated_at: 1,
        tag_ids: tagIds,
      };
      return { entity, entities: [entity], isNew: true };
    },
  );

  const shown: string[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    shown.push(
      event.type === "showSaveNotification" ? event.status : event.type,
    );
  });
  const services = setupContentScriptTestServices({
    webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules,
  });
  onTestFinished(() => answer.resolve());
  return {
    ...app,
    page,
    services,
    modules,
    answer,
    requests,
    requested: requested.promise,
    shown,
    events,
    reports: () =>
      app.capturedErrors.map((event) =>
        event.type === "captureError"
          ? [
              (event.error as Error).message,
              event.options?.context,
              event.options?.errorClass,
            ]
          : event.type,
      ),
    storedPosts: async () => {
      const { rows } = await sql.query<{ url: string; tags: string[] }>(
        `select content.metadata->>'url' as url,
                array_remove(array_agg(tag.special_type), null) as tags
           from public.user_content_entities library
           join public.content_entities content on content.id = library.content_id
           left join public.user_content_entity_tags tagged on tagged.user_library_id = library.id
           left join public.user_tags tag on tag.id = tagged.tag_id
          where library.user_id = $1
          group by content.id`,
        [userId],
      );
      return rows;
    },
  };
}

/** Waits longer than the default second, because a cold test database is slow. */
const eventually = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 10_000 });

type SiteApp = Awaited<ReturnType<typeof setup>>;

const element = (selector: string) =>
  document.querySelector<HTMLElement>(selector)!;

async function likeReel(app: SiteApp) {
  const { facebook } = app.services;
  facebook.attachEvents(app.events);
  await facebook.initialize();
  onTestFinished(() => facebook.cleanup());
  element('[aria-label="Like"]').click();
  return facebook;
}

async function startTikTok(app: SiteApp) {
  const tiktok = app.services.tiktok!;
  tiktok.attachEvents(app.events);
  await tiktok.initialize();
  onTestFinished(() => tiktok.cleanup());
  return tiktok;
}

async function likeTikTok(app: SiteApp) {
  const tiktok = await startTikTok(app);
  element("button").click();
  return tiktok;
}

async function saveTikTokFromMenu(app: SiteApp) {
  const tiktok = await startTikTok(app);
  element(".memex-tiktok-save-menu-item").click();
  return tiktok;
}

const reel = { url: FACEBOOK_REEL, html: REEL_PAGE };
const tiktokFeed = { url: "https://www.tiktok.com/foryou", html: TIKTOK_FEED };
const tiktokMenu = { url: "https://www.tiktok.com/foryou", html: TIKTOK_MENU };

const siteSaves = [
  {
    name: "a Facebook reel",
    page: reel,
    save: likeReel,
    stored: { url: FACEBOOK_REEL, tags: ["like"] },
    context: "cs-facebook-reel-save",
  },
  {
    name: "a TikTok video of the feed",
    page: tiktokFeed,
    save: likeTikTok,
    stored: { url: TIKTOK_VIDEO, tags: ["like"] },
    context: "cs-tiktok-feed-save",
  },
  {
    name: "a TikTok video of the menu",
    page: tiktokMenu,
    save: saveTikTokFromMenu,
    stored: { url: TIKTOK_VIDEO, tags: [] },
    context: "cs-tiktok-context-menu-save",
  },
];

it.each(siteSaves)(
  "stores $name when the script stops during the save",
  async ({ page, save, stored }) => {
    const app = await setup(page);
    const logic = await save(app);
    await app.requested;
    expect(app.shown).toEqual(["saving"]);
    expect(await app.storedPosts()).toEqual([]);
    await logic.cleanup();

    app.answer.resolve();

    await eventually(() => expect(app.shown).toEqual(["saving", "success"]));
    expect(await app.storedPosts()).toEqual([stored]);
    expect(app.reports()).toEqual([]);
  },
  30000,
);

it.each(siteSaves)(
  "reports a failed save of $name one time after the stop",
  async ({ page, save, context }) => {
    const app = await setup(page);
    const logic = await save(app);
    await app.requested;
    await logic.cleanup();

    app.answer.reject(new Error("offline"));

    await eventually(() => expect(app.shown).toEqual(["saving", "error"]));
    expect(app.reports()).toEqual([["offline", context, "red"]]);
    expect(await app.storedPosts()).toEqual([]);
  },
  30000,
);

it.each(siteSaves)(
  "reports a pricing request that rejects, for $name",
  async ({ page, save, context }) => {
    const app = await setup(page);
    app.services.upgradeFlow = {
      hasNativePurchases: () => false,
      requestUpgradeFlow: async () => {
        throw new Error("no pricing page");
      },
    };
    await save(app);
    await app.requested;

    app.answer.reject(
      Object.assign(new Error("no credits"), {
        errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
      }),
    );

    await eventually(() =>
      expect(app.reports()).toEqual([["no pricing page", context, "red"]]),
    );
    expect(app.shown).toEqual(["saving", "error"]);
    expect(await app.storedPosts()).toEqual([]);
  },
  30000,
);

it("accepts the next TikTok save while the onboarding update still runs", async () => {
  const app = await setup(tiktokFeed);
  const onboarding = app.holdNext("user_profiles");
  app.answer.resolve();
  await likeTikTok(app);
  await onboarding.reached;
  await eventually(() => expect(app.shown).toEqual(["saving", "success"]));

  element("button").click();

  await eventually(async () => expect(await app.storedPosts()).toHaveLength(2));
}, 30000);

it("offers an arXiv save again that fails after the stop", async () => {
  const app = await setup(arxivPage);
  const arxiv = app.services.arxiv!;
  await arxiv.initialize();
  const button = element(".memex-arxiv-save-button");
  button.click();
  expect(button.getAttribute("aria-busy")).toBe("true");
  await app.requested;
  await arxiv.cleanup();

  app.answer.reject(new Error("offline"));

  await eventually(() => expect(button.hasAttribute("aria-busy")).toBe(false));
  expect(button.textContent).toBe("Save failed. Try again");
  expect(app.reports()).toEqual([["offline", "arxiv-save-pdf", "yellow"]]);
  expect(await app.storedPosts()).toEqual([]);
}, 30000);

it("stores an arXiv paper when the script stops during the save", async () => {
  const app = await setup(arxivPage);
  const arxiv = app.services.arxiv!;
  await arxiv.initialize();
  const button = element(".memex-arxiv-save-button");
  button.click();
  await arxiv.cleanup();

  app.answer.resolve();

  await eventually(() => expect(button.hasAttribute("aria-busy")).toBe(false));
  expect(await app.storedPosts()).toEqual([{ url: ARXIV_PDF, tags: [] }]);
  expect(app.reports()).toEqual([]);
}, 30000);

it("reports an arXiv viewer tab that does not open", async () => {
  const app = await setup(arxivPage);
  vi.spyOn(app.webExtAPIs.tabs, "create").mockRejectedValue(
    new Error("no window"),
  );
  const arxiv = app.services.arxiv!;
  await arxiv.initialize();
  onTestFinished(() => arxiv.cleanup());

  element(".memex-arxiv-viewer-button").click();

  await eventually(() =>
    expect(app.reports()).toEqual([
      ["no window", "arxiv-open-viewer", "yellow"],
    ]),
  );
}, 30000);

function startInstagram(app: SiteApp) {
  const logic = new InstagramInteractionLogic({ bgModules: app.bgModules });
  logic.attachEvents(app.events);
  return {
    logic,
    like: () =>
      logic.saveInstagramViaInteraction({
        url: INSTAGRAM_POST,
        saveType: "like",
      }),
  };
}

it("stores a liked Instagram post when the script stops during the save", async () => {
  const app = await setup({ url: INSTAGRAM_POST });
  const { logic, like } = startInstagram(app);
  await logic.initialize();
  const save = like();
  await app.requested;
  await logic.cleanup();

  app.answer.resolve();
  await save;

  expect(await app.storedPosts()).toEqual([{ url: INSTAGRAM_POST, tags: [] }]);
  expect(app.shown).toEqual(["saving", "success"]);
  expect(app.reports()).toEqual([]);
}, 30000);

it("saves no Instagram post for a save type that the user turned off", async () => {
  const app = await setup({ url: INSTAGRAM_POST });
  await app.bgModules.settings.updateSettings({
    ...SETTINGS_CONFIG,
    instagramIntegration: {
      ...SETTINGS_CONFIG.instagramIntegration,
      config: { enabledSaveTypes: ["save"] },
    },
  });
  app.answer.resolve();

  await startInstagram(app).like();

  expect(app.requests).toEqual([]);
  expect(await app.storedPosts()).toEqual([]);
  expect(app.shown).toEqual([]);
}, 30000);

it("reports a failed Instagram save one time after the stop", async () => {
  const app = await setup({ url: INSTAGRAM_POST });
  const { logic, like } = startInstagram(app);
  await logic.initialize();
  const save = like();
  await app.requested;
  await logic.cleanup();

  app.answer.reject(new Error("offline"));

  await expect(save).rejects.toThrow("offline");
  expect(app.shown).toEqual(["saving", "error", "showError"]);
  expect(app.reports()).toEqual([
    ["offline", "save-instagram-via-interaction", "red"],
  ]);
  expect(await app.storedPosts()).toEqual([]);
}, 30000);

it("reports an Instagram save that cannot read the settings", async () => {
  const app = await setup({ url: INSTAGRAM_POST });
  const settings = app.holdNext("memex_get_current_user_settings");
  const save = startInstagram(app).like();
  const failure = expect(save).rejects.toThrow("no settings");
  await settings.reached;

  settings.fail(new Error("no settings"));

  await failure;

  expect(app.requests).toEqual([]);
  expect(app.reports()).toEqual([
    [
      expect.stringContaining("no settings"),
      "save-instagram-via-interaction",
      "red",
    ],
  ]);
}, 30000);

function startX(app: SiteApp) {
  const logic = new TwitterInteractionLogic({
    isOnboardingTwitterUrl: (url) => url === X_POST,
    bgModules: app.bgModules,
  });
  logic.attachEvents(app.events);
  return {
    logic,
    like: () =>
      logic.saveTweetViaInteraction({ url: X_POST, saveType: "like" }),
  };
}

it("stores a liked X post when the script stops during the save", async () => {
  const app = await setup({ url: X_POST });
  const { logic, like } = startX(app);
  await logic.initialize();
  const save = like();
  await app.requested;
  await logic.cleanup();

  app.answer.resolve();
  await save;

  expect(await app.storedPosts()).toEqual([{ url: X_POST, tags: ["like"] }]);
  expect(app.shown).toEqual([
    "saving",
    "success",
    "onboarding_completeSubsteps",
  ]);
  expect(app.reports()).toEqual([]);
}, 30000);

it("reports a failed X save one time after the stop", async () => {
  const app = await setup({ url: X_POST });
  const { logic, like } = startX(app);
  await logic.initialize();
  const save = like();
  await app.requested;
  await logic.cleanup();

  app.answer.reject(new Error("offline"));

  await expect(save).rejects.toThrow("offline");
  expect(app.shown).toEqual(["saving", "error", "showError"]);
  expect(app.reports()).toEqual([
    ["offline", "save-tweet-via-interaction", "red"],
  ]);
  expect(await app.storedPosts()).toEqual([]);
}, 30000);

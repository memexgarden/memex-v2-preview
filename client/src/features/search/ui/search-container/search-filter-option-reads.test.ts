import { describe, expect, it } from "vitest";
import type { NamedEntityFilterOptionsPage } from "@app/common/features/named-entities/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";

const ENTITY_READ = "search-named-entity-filter-options";
const DOMAIN_READ = "search_user_web_domains";

type SearchApp = Awaited<ReturnType<typeof setupSearchApp>>;

const savePages = async (
  { sql }: SearchApp,
  userId: string,
  domains: string[],
) => {
  for (const domain of domains) {
    await sql.query(
      `with page as (
         insert into public.content_entities (type, external_id, metadata)
         values ('web', $2, jsonb_build_object('url', $2::text)) returning id
       )
       insert into public.user_content_entities (user_id, content_id)
       select $1, id from page`,
      [userId, `https://${domain}/`],
    );
  }
};

const entityPage = (
  names: string[],
  nextCursor?: NamedEntityFilterOptionsPage["nextCursor"],
): NamedEntityFilterOptionsPage => ({
  options: names.map((name) => ({
    id: name,
    canonicalName: name,
    normalizedName: name.toLowerCase(),
    kind: "person",
    associationCount: 1,
  })),
  hasMore: nextCursor != null,
  nextCursor,
});

/** A started search whose domains are loaded. Entity reads wait for the test. */
async function startSearch() {
  const app = await setupSearchApp();
  await savePages(app, app.firstUser.id, [
    "developer.mozilla.org",
    "en.wikipedia.org",
    "support.mozilla.org",
  ]);
  await savePages(app, app.secondUser.id, ["postgresql.org"]);
  const entities = holdCloudCalls<{ query: string; cursor?: unknown }>(
    app.cloud,
    ENTITY_READ,
  );
  const { logic } = app;
  await logic.initialize();
  await expect.poll(() => logic.state.domainFiltersLoadState).toBe("success");
  return {
    ...app,
    entities,
    entityNames: () => logic.state.namedEntityFilterOptions.map(({ id }) => id),
    loadFirstEntities: async () => {
      const index = entities.calls.length;
      logic.setNamedEntityFilterQuery("");
      const { reply } = await entities.next(index);
      reply.resolve(
        entityPage(["Ada Lovelace"], {
          associationCount: 1,
          namedEntityId: "Ada Lovelace",
        }),
      );
      await expect.poll(() => logic.state.namedEntityFilterHasMore).toBe(true);
    },
  };
}

/** Lets late answers and their reports arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("search filter option reads", () => {
  it("drops the late failure of a domain search that newer text replaced", async () => {
    const { logic, holdNext, reportsOf, shownErrors } = await startSearch();
    const older = holdNext(DOMAIN_READ);
    logic.setDomainFilterQuery("wiki");
    await older.reached;

    logic.setDomainFilterQuery("mozilla");
    older.fail(new Error("Server unavailable"));
    await expect.poll(() => logic.state.domainFiltersLoadState).toBe("success");
    await settle();

    expect(logic.state.domainFilterOptions).toEqual([
      "developer.mozilla.org",
      "support.mozilla.org",
    ]);
    expect(reportsOf("domain-filter")).toEqual([]);
    expect(shownErrors).toEqual([]);
  }, 30_000);

  it("shows and reports the failure of the current domain search one time", async () => {
    const { logic, holdNext, reportsOf, shownErrors } = await startSearch();
    const read = holdNext(DOMAIN_READ);
    logic.setDomainFilterQuery("wiki");
    await read.reached;
    read.fail(new Error("Server unavailable"));

    await expect.poll(() => logic.state.domainFiltersLoadState).toBe("error");
    await expect
      .poll(() => reportsOf("domain-filter"))
      .toEqual(["search-domain-filter-options-load-failed"]);
    expect(shownErrors).toHaveLength(1);
  }, 30_000);

  it("drops the late failure of an entity search that newer text replaced", async () => {
    const { logic, entities, entityNames, reportsOf, shownErrors } =
      await startSearch();
    logic.setNamedEntityFilterQuery("ad");
    const older = await entities.next();

    logic.setNamedEntityFilterQuery("alan");
    older.reply.reject(new Error("Server unavailable"));
    const newer = await entities.next(1);
    expect(newer.input.query).toBe("alan");
    newer.reply.resolve(entityPage(["Alan Kay"]));

    await expect.poll(entityNames).toEqual(["Alan Kay"]);
    await settle();
    expect(reportsOf("named-entity-filter")).toEqual([]);
    expect(shownErrors).toEqual([]);
  }, 30_000);

  it("loads one more page at a time and drops it when the text changes", async () => {
    const { logic, entities, entityNames, loadFirstEntities } =
      await startSearch();
    await loadFirstEntities();

    const more = logic.loadMoreNamedEntityFilters();
    void logic.loadMoreNamedEntityFilters();
    const page = await entities.next(1);
    logic.setNamedEntityFilterQuery("alan");
    void logic.loadMoreNamedEntityFilters();
    page.reply.resolve(entityPage(["Barbara Liskov"]));
    await more;

    expect(entityNames()).toEqual(["Ada Lovelace"]);
    expect(logic.state.loadMoreNamedEntityFiltersState).toBe("pristine");
    const newer = await entities.next(2);
    expect(newer.input).toMatchObject({ query: "alan" });
    expect(newer.input.cursor).toBeUndefined();
    newer.reply.resolve(entityPage(["Alan Kay"]));
    await expect.poll(entityNames).toEqual(["Alan Kay"]);
    expect(entities.calls).toHaveLength(3);
  }, 30_000);

  it("appends the next page of entities and shows its failure", async () => {
    const { logic, entities, entityNames, loadFirstEntities, reportsOf } =
      await startSearch();
    await loadFirstEntities();

    const failed = logic.loadMoreNamedEntityFilters();
    (await entities.next(1)).reply.reject(new Error("Server unavailable"));
    await failed;
    expect(logic.state.loadMoreNamedEntityFiltersError).toBe(
      "Server unavailable",
    );
    await expect
      .poll(() => reportsOf("named-entity-filter"))
      .toEqual(["search-named-entity-filter-options-load-failed"]);

    const loaded = logic.loadMoreNamedEntityFilters();
    (await entities.next(2)).reply.resolve(entityPage(["Barbara Liskov"]));
    await loaded;
    expect(entityNames()).toEqual(["Ada Lovelace", "Barbara Liskov"]);
    expect(logic.state.loadMoreNamedEntityFiltersError).toBeNull();
  }, 30_000);

  it("keeps an entity search when the domain text changes", async () => {
    const { logic, entities, entityNames } = await startSearch();
    logic.setNamedEntityFilterQuery("ada");
    const { reply } = await entities.next();

    logic.setDomainFilterQuery("wiki");
    await expect
      .poll(() => logic.state.domainFilterOptions)
      .toEqual(["en.wikipedia.org"]);
    reply.resolve(entityPage(["Ada Lovelace"]));

    await expect.poll(entityNames).toEqual(["Ada Lovelace"]);
  }, 30_000);

  it("replaces the options when the account changes during the reads", async () => {
    const app = await startSearch();
    const { logic, entities, entityNames } = app;
    const domains = app.holdNext(DOMAIN_READ);
    logic.setDomainFilterQuery("org");
    logic.setNamedEntityFilterQuery("ada");
    await domains.reached;
    const first = await entities.next();

    await app.switchTo(app.second);
    app.globalLogic.acceptAuthenticatedUser(app.secondUser);
    expect(logic.state.domainFilterOptions).toEqual([]);
    domains.release();
    first.reply.resolve(entityPage(["Ada Lovelace"]));

    await expect
      .poll(() => logic.state.domainFilterOptions)
      .toEqual(["postgresql.org"]);
    await settle();
    expect(entityNames()).toEqual([]);
  }, 30_000);

  it("keeps the options of the shown text when the search scope changes", async () => {
    const { logic, globalLogic, entities, entityNames, paths } =
      await startSearch();
    logic.openFilters();
    logic.setDomainFilterQuery("mozilla");
    logic.setNamedEntityFilterQuery("alan");
    (await entities.next(entities.calls.length)).reply.resolve(
      entityPage(["Alan Kay"]),
    );
    await expect.poll(entityNames).toEqual(["Alan Kay"]);
    const domainReads = () => paths.filter((path) => path === DOMAIN_READ);
    const before = domainReads().length;

    logic.receiveInputs({
      globalState: globalLogic.state,
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: "dashboard",
      contentEntitySet: { key: "tab", ids: [] },
    });
    await expect.poll(() => domainReads().length).toBeGreaterThan(before);
    await expect.poll(() => logic.state.domainFiltersLoadState).toBe("success");

    expect(logic.state.domainFilterOptions).toEqual([
      "developer.mozilla.org",
      "support.mozilla.org",
    ]);
    expect(entities.calls.at(-1)?.input.query).toBe("alan");
  }, 30_000);

  it("stops the reads and reports nothing after the page closes", async () => {
    const { logic, entities, holdNext, reportsOf, shownErrors } =
      await startSearch();
    const domains = holdNext(DOMAIN_READ);
    logic.setDomainFilterQuery("wiki");
    logic.setNamedEntityFilterQuery("ada");
    await domains.reached;
    const { reply } = await entities.next();

    await logic.cleanup();
    domains.fail(new Error("Server unavailable"));
    reply.reject(new Error("Server unavailable"));
    await settle();

    expect(reportsOf("filter-options")).toEqual([]);
    expect(shownErrors).toEqual([]);
  }, 30_000);
});

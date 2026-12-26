import { describe, expect, it } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  NamedEntityFilterOptionsPage,
  NamedEntityKind,
} from "@app/common/features/named-entities/types";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import type { SearchComponentInnerProps } from "./search-component-props";
import { getSearchFilterAndShareFlags } from "./search-filter-and-share-flags";
import { setupSearchApp } from "./test-search-app";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

runOnTestServer();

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

/** Products and companies that a captured public post names, most used first. */
const post = loadFacebookTomBilyeuPostFixture().expected;
const postEntities = [
  { name: "Claude", kind: "product" },
  { name: "Amazon", kind: "organization" },
  { name: "Reddit", kind: "organization" },
  { name: "Quest Nutrition", kind: "organization" },
].filter(({ name }) => post.text.includes(name));

const savePostEntities = async ({ sql, firstUser }: SearchApp) => {
  for (const [index, { name, kind }] of postEntities.entries()) {
    await sql.query(
      `with entity as (
         insert into public.named_entities (canonical_name, kind)
         values ($2, $3) returning id
       ), alias as (
         insert into public.named_entity_aliases
           (named_entity_id, alias, normalized_alias, is_primary)
         select id, $2, lower($2), true from entity
       )
       insert into public.user_named_entities
         (user_id, named_entity_id, saved_content_count)
       select $1, id, $4 from entity`,
      [firstUser.id, name, kind, postEntities.length - index],
    );
  }
};

type EntityRequest = {
  query?: string;
  limit: number;
  cursor?: NamedEntityFilterOptionsPage["nextCursor"];
};

/** Answers a request as the server does, for the account of its session. */
const readEntityPage = async (
  { db, sql }: SearchApp,
  { query, limit, cursor }: EntityRequest,
): Promise<NamedEntityFilterOptionsPage> => {
  const { data: auth } = await db.auth.getSession();
  const matches = await sql.query<{ id: string }>(
    "select named_entity_id as id from public.named_entity_aliases where normalized_alias like $1 || '%'",
    [query],
  );
  const { data, error } = await db.rpc("search_named_entity_filter_options", {
    p_user_id: auth.session!.user.id,
    p_limit: limit + 1,
    p_cursor_association_count: cursor?.associationCount,
    p_cursor_named_entity_id: cursor?.namedEntityId,
    p_named_entity_ids: query ? matches.rows.map(({ id }) => id) : undefined,
  });
  if (error) throw error;
  const options = data.slice(0, limit).map((row) => ({
    id: row.id,
    canonicalName: row.name,
    normalizedName: row.normalized_name,
    kind: row.kind as NamedEntityKind,
    associationCount: row.association_count,
  }));
  const last = options.at(-1);
  return {
    options,
    hasMore: data.length > limit,
    nextCursor: last && {
      associationCount: last.associationCount,
      namedEntityId: last.id,
    },
  };
};

/** A started search whose domains are loaded. */
async function startSearch() {
  const app = await setupSearchApp();
  await savePages(app, app.firstUser.id, [
    "developer.mozilla.org",
    "en.wikipedia.org",
    "support.mozilla.org",
  ]);
  await savePages(app, app.secondUser.id, ["postgresql.org"]);
  await savePostEntities(app);
  let pageSize = 50;
  app.cloud.setMockResponse(ENTITY_READ, (request: EntityRequest) =>
    readEntityPage(app, { ...request, limit: pageSize }),
  );
  const { calls, holdAnswer } = watchCloudCalls(app);
  const entityReads = () => calls.filter((name) => name === ENTITY_READ).length;
  const { logic } = app;
  await logic.initialize();
  await expect.poll(() => logic.state.domainFiltersLoadState).toBe("success");
  const entityNames = () =>
    logic.state.namedEntityFilterOptions.map(
      ({ canonicalName }) => canonicalName,
    );
  return {
    ...app,
    entityReads,
    entityNames,
    allEntityNames: postEntities.map(({ name }) => name),
    /** Holds the answer of the next entity read, or of a later one. */
    holdEntities: (next = 1) => holdAnswer(ENTITY_READ, entityReads() + next),
    /** Loads the first of the pages that have one entity each. */
    loadFirstEntity: async () => {
      pageSize = 1;
      logic.setNamedEntityFilterQuery("");
      await expect.poll(entityNames).toEqual(["Claude"]);
      expect(logic.state.namedEntityFilterHasMore).toBe(true);
    },
  };
}

/** Lets late answers and their reports arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("search filter option reads", () => {
  it("pages through the signed-in user's saved domains", async () => {
    const app = await setupSearchApp();
    await savePages(app, app.firstUser.id, [
      "developer.mozilla.org",
      "en.wikipedia.org",
      "support.mozilla.org",
    ]);
    await savePages(app, app.secondUser.id, ["postgresql.org"]);
    const { search } = app.bgModules;
    await expect(search.getWebDomainFilterOptions({})).resolves.toEqual([
      "developer.mozilla.org",
      "en.wikipedia.org",
      "support.mozilla.org",
    ]);
    await expect(
      search.getWebDomainFilterOptions({ query: "mozilla", limit: 1 }),
    ).resolves.toEqual(["developer.mozilla.org"]);
    await expect(
      search.getWebDomainFilterOptions({
        query: "mozilla",
        limit: 1,
        offset: 1,
      }),
    ).resolves.toEqual(["support.mozilla.org"]);
  });

  it("preserves the database error when reading another account's domains", async () => {
    const { storage, secondUser } = await setupSearchApp();
    await expect(
      runBoundaryEffect(
        storage.pageInteractions.getWebDomainFilterOptions({
          user_id: secondUser.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "42501", message: "Forbidden" });
  });

  it("skips a cancelled read and aborts a pending domain request", async () => {
    const { bgModules, paths, holdNext } = await setupSearchApp();
    const { search } = bgModules;
    await expect(
      search.getWebDomainFilterOptions({}, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(paths).not.toContain(DOMAIN_READ);

    const held = holdNext(DOMAIN_READ);
    const caller = new AbortController();
    const read = search.getWebDomainFilterOptions(
      {},
      { signal: caller.signal },
    );
    const request = await held.reached;
    expect(request.signal.aborted).toBe(false);
    caller.abort();
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    expect(request.signal.aborted).toBe(true);
    held.release();
  });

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
    const { logic, holdEntities, entityNames, reportsOf, shownErrors } =
      await startSearch();
    const older = holdEntities();
    logic.setNamedEntityFilterQuery("am");
    expect(await older.reached).toMatchObject({ query: "am" });

    logic.setNamedEntityFilterQuery("reddit");
    older.fail(new Error("Server unavailable"));

    await expect.poll(entityNames).toEqual(["Reddit"]);
    await settle();
    expect(reportsOf("named-entity-filter")).toEqual([]);
    expect(shownErrors).toEqual([]);
  }, 30_000);

  it("loads one more page at a time and drops it when the text changes", async () => {
    const { logic, holdEntities, entityReads, entityNames, loadFirstEntity } =
      await startSearch();
    await loadFirstEntity();
    const before = entityReads();
    const page = holdEntities();
    const newer = holdEntities(2);

    const more = logic.loadMoreNamedEntityFilters();
    void logic.loadMoreNamedEntityFilters();
    await page.reached;
    logic.setNamedEntityFilterQuery("reddit");
    void logic.loadMoreNamedEntityFilters();
    page.release();
    await more;

    expect(entityNames()).toEqual(["Claude"]);
    expect(logic.state.loadMoreNamedEntityFiltersState).toBe("pristine");
    const request = await newer.reached;
    expect(request).toMatchObject({ query: "reddit" });
    expect(request.cursor).toBeUndefined();
    newer.release();
    await expect.poll(entityNames).toEqual(["Reddit"]);
    expect(entityReads()).toBe(before + 2);
  }, 30_000);

  it("appends the next page of entities and shows its failure", async () => {
    const { logic, holdEntities, entityNames, loadFirstEntity, reportsOf } =
      await startSearch();
    await loadFirstEntity();

    const page = holdEntities();
    const failed = logic.loadMoreNamedEntityFilters();
    await page.reached;
    page.fail(new Error("Server unavailable"));
    await failed;
    expect(logic.state.loadMoreNamedEntityFiltersError).toBe(
      "Server unavailable",
    );
    await expect
      .poll(() => reportsOf("named-entity-filter"))
      .toEqual(["search-named-entity-filter-options-load-failed"]);

    await logic.loadMoreNamedEntityFilters();
    expect(entityNames()).toEqual(["Claude", "Amazon"]);
    expect(logic.state.loadMoreNamedEntityFiltersError).toBeNull();
  }, 30_000);

  it("keeps an entity search when the domain text changes", async () => {
    const { logic, holdEntities, entityNames } = await startSearch();
    const read = holdEntities();
    logic.setNamedEntityFilterQuery("claude");
    await read.reached;

    logic.setDomainFilterQuery("wiki");
    await expect
      .poll(() => logic.state.domainFilterOptions)
      .toEqual(["en.wikipedia.org"]);
    read.release();

    await expect.poll(entityNames).toEqual(["Claude"]);
  }, 30_000);

  it("replaces the options when the account changes during the reads", async () => {
    const app = await startSearch();
    const { logic, entityNames } = app;
    const domains = app.holdNext(DOMAIN_READ);
    const entities = app.holdEntities();
    logic.setDomainFilterQuery("org");
    logic.setNamedEntityFilterQuery("claude");
    await domains.reached;
    await entities.reached;

    await app.switchTo(app.second);
    app.globalLogic.acceptAuthenticatedUser(app.secondUser);
    expect(logic.state.domainFilterOptions).toEqual([]);
    domains.release();
    entities.release();

    await expect
      .poll(() => logic.state.domainFilterOptions)
      .toEqual(["postgresql.org"]);
    await settle();
    expect(entityNames()).toEqual([]);
  }, 30_000);

  it.each(["website", "entity"])(
    "offers to clear a filter on one %s, and then shows all options again",
    async (kind) => {
      const { logic, entityNames, allEntityNames } = await startSearch();
      const readFlags = () =>
        getSearchFilterAndShareFlags({
          props: {} as SearchComponentInnerProps,
          isSharedSearchMode: false,
          state: logic.state,
        });
      logic.openFilters();
      logic.toggleCollapsedFilterSection("namedEntities");
      await expect.poll(entityNames).toEqual(allEntityNames);
      expect(readFlags().shouldEnableClearFilters).toBe(false);

      await (kind === "website"
        ? logic.toggleDomainFilter("en.wikipedia.org")
        : logic.toggleNamedEntityId(
            logic.state.namedEntityFilterOptions[0]!.id,
          ));
      // A shared link cannot hold this filter, so there is nothing to share.
      expect(readFlags()).toMatchObject({
        shouldEnableClearFilters: true,
        canShareCurrentSearch: false,
      });

      await logic.resetSearchFilters();
      await expect.poll(entityNames).toEqual(allEntityNames);
      await expect.poll(() => logic.state.domainFilterOptions).toHaveLength(3);
      expect(readFlags().shouldEnableClearFilters).toBe(false);
    },
    30_000,
  );

  it("keeps the options of the shown text when the search scope changes", async () => {
    const { logic, globalLogic, entityNames, paths } = await startSearch();
    logic.openFilters();
    logic.setDomainFilterQuery("mozilla");
    logic.setNamedEntityFilterQuery("reddit");
    await expect.poll(entityNames).toEqual(["Reddit"]);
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
    expect(entityNames()).toEqual(["Reddit"]);
  }, 30_000);

  it("fills an open entity filter again after a reset of the filters", async () => {
    const { logic, entityNames, allEntityNames } = await startSearch();
    logic.openFilters();
    logic.toggleCollapsedFilterSection("namedEntities");
    logic.setNamedEntityFilterQuery("reddit");
    await expect.poll(entityNames).toEqual(["Reddit"]);

    await logic.resetSearchFilters();

    await expect.poll(entityNames).toEqual(allEntityNames);
    expect(logic.state.namedEntityFilterQuery).toBe("");
  }, 30_000);

  it("reads the entities after a reset only when their filter opens", async () => {
    const { logic, entityNames, entityReads, allEntityNames } =
      await startSearch();
    logic.openFilters();
    logic.toggleCollapsedFilterSection("namedEntities");
    await expect.poll(entityNames).toEqual(allEntityNames);
    logic.toggleCollapsedFilterSection("namedEntities");
    const before = entityReads();

    await logic.resetSearchFilters();
    await settle();
    expect(entityReads()).toBe(before);

    logic.toggleCollapsedFilterSection("namedEntities");
    await expect.poll(entityNames).toEqual(allEntityNames);
  }, 30_000);

  it("stops the reads and reports nothing after the page closes", async () => {
    const { logic, holdEntities, holdNext, reportsOf, shownErrors } =
      await startSearch();
    const domains = holdNext(DOMAIN_READ);
    const entities = holdEntities();
    logic.setDomainFilterQuery("wiki");
    logic.setNamedEntityFilterQuery("claude");
    await domains.reached;
    await entities.reached;

    await logic.cleanup();
    domains.fail(new Error("Server unavailable"));
    entities.fail(new Error("Server unavailable"));
    await settle();

    expect(reportsOf("filter-options")).toEqual([]);
    expect(shownErrors).toEqual([]);
  }, 30_000);
});

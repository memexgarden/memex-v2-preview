import type { UserDoc } from "@app/common/features/users/types";
import { setupSharedReadApp } from "./shared-read-app";

export const importUrls = [
  "https://example.com/one",
  "https://example.com/two",
];

const progressKey = (userId: string) =>
  `dashboardSaveContentBulkImportProgressJobs:v1:${userId}`;

export type StoredProgress = {
  version: 1;
  userId?: string;
  jobs: {
    id: string;
    trigger: "add-content";
    items: { processingRequestId: string; url: string; status: string }[];
    tagIds: string[];
    isExpanded: boolean;
    createdAt: number;
  }[];
};

/**
 * Two accounts with the real background, browser storage and database. Only
 * the save function of the cloud service is a double. It accepts links when
 * `save` resolves, and stores their processing requests as the server does.
 */
export async function setupBulkImportApp() {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, sql, webExtAPIs } = app;
  const local = webExtAPIs.storage.local;
  const save = Promise.withResolvers<void>();
  const saves: unknown[] = [];
  /** Fields that the server adds to a single saved link. */
  const savedEntityFields: { tag_ids?: string[] } = {};

  const queueRequest = async (userId: string, url: string): Promise<string> => {
    const { rows } = await sql.query<{ id: string }>(
      `insert into public.content_processing_requests
         (user_id, source, original_payload, overall_status, fetch_status)
       values ($1, 'save-content-bulk-import-item', jsonb_build_object('data', jsonb_build_object('url', $2::text)), 'queued', 'pending')
       returning id`,
      [userId, url],
    );
    return rows[0].id;
  };
  // This storage method returns its entry and writes no row. Record its accounts.
  const inboxStorage = app.storage.pageInteractions;
  const recordFailedUrl = inboxStorage.upsertFailedUrlInboxEntry;
  const failedUrlAccounts: string[] = [];
  inboxStorage.upsertFailedUrlInboxEntry = (entry) => {
    failedUrlAccounts.push(entry.userId);
    return recordFailedUrl(entry);
  };
  const { getCurrentUser } = app.services.auth;
  cloud.setMockResponse(
    "save-content-entity",
    async (input: {
      items?: { data: { url: string } }[];
      data?: { url: string };
    }) => {
      const userId = (await getCurrentUser())!.uid;
      saves.push(input);
      await save.promise;
      if (!input.items) {
        const entity = {
          ...input.data,
          id: crypto.randomUUID(),
          type: "web",
          created_at: 1,
          updated_at: 1,
          ...savedEntityFields,
        };
        return { entity, entities: [entity], isNew: true };
      }
      const requestIds: string[] = [];
      for (const item of input.items)
        requestIds.push(await queueRequest(userId, item.data.url));
      return {
        results: requestIds.map((processingRequestId) => ({
          ok: true,
          queued: true,
          processingRequestId,
        })),
      };
    },
  );

  const allowImports = () =>
    globalLogic.setUsageEntitlement({
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 5_000_000,
    });
  allowImports();

  return {
    ...app,
    save,
    saves,
    savedEntityFields,
    failedUrlAccounts,
    queueRequest,
    signIn: async (user: UserDoc) => {
      await app.switchTo(
        user.id === app.first.user.id ? app.first : app.second,
      );
      globalLogic.acceptAuthenticatedUser(user);
      allowImports();
      await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
    },
    /** The server finishes each queued link of the account. */
    finishImports: async (userId: string) => {
      const { rows } = await sql.query<{ id: string; url: string }>(
        "select id, original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1 and source = 'save-content-bulk-import-item'",
        [userId],
      );
      for (const { id, url } of rows) {
        // The tests of a file share one database, so the page can exist.
        await sql.query(
          "insert into public.content_entities (type, external_id, metadata) values ('web', $1, jsonb_build_object('url', $1::text, 'title', $1::text)) on conflict do nothing",
          [url],
        );
        const content = await sql.query<{ id: string }>(
          "select id from public.content_entities where type = 'web' and external_id = $1",
          [url],
        );
        await sql.query(
          "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web') on conflict do nothing",
          [userId, content.rows[0].id],
        );
        await sql.query(
          "update public.content_processing_requests set content_entity_id = $2, fetch_status = 'completed', overall_status = 'completed' where id = $1",
          [id, content.rows[0].id],
        );
      }
    },
    addFailedUrl: (userId: string, url: string) =>
      sql.query(
        `insert into public.content_processing_requests
           (user_id, original_payload, overall_status, fetch_status, last_error_stage)
         values ($1, jsonb_build_object('data', jsonb_build_object('url', $2::text)), 'failed', 'failed', 'fetch')`,
        [userId, url],
      ),
    failedUrls: async (userId: string) => {
      const { rows } = await sql.query<{ url: string }>(
        "select original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1 and source = 'save-content-entity' and overall_status = 'failed' order by url",
        [userId],
      );
      return rows.map((row) => row.url);
    },
    local,
    storeProgress: (userId: string, value: StoredProgress) =>
      local.set({ [progressKey(userId)]: value }),
    storedJobs: async (userId: string) => {
      const key = progressKey(userId);
      const values = (await local.get(key)) as Record<
        string,
        StoredProgress | null | undefined
      >;
      return values[key]?.jobs ?? [];
    },
    finishInOtherTab: (userId: string) => local.remove(progressKey(userId)),
    /** Holds the reads of the stored progress until the test releases them. */
    holdProgressReads: () => {
      const gate = Promise.withResolvers<void>();
      const read = local.get.bind(local);
      Object.assign(local, {
        get: async (keys: string | string[]) => {
          if ([keys].flat().some((key) => String(key).includes("BulkImport")))
            await gate.promise;
          return read(keys);
        },
      });
      return gate.resolve;
    },
    rows: () =>
      Object.values(globalLogic.state.pendingSearchEntries).map(
        (entry) => `${entry.url} ${entry.loadState}`,
      ),
    itemStates: () =>
      globalLogic.state.saveContentBulkImportProgress?.jobs.flatMap((job) =>
        job.items.map((item) => item.status),
      ) ?? [],
  };
}

export function storedImport(
  userId: string,
  processingRequestId: string,
): StoredProgress {
  return {
    version: 1,
    userId,
    jobs: [
      {
        id: "earlier",
        trigger: "add-content",
        items: [
          {
            processingRequestId,
            url: "https://example.com/earlier",
            status: "queued",
          },
        ],
        tagIds: [],
        isExpanded: false,
        createdAt: 1,
      },
    ],
  };
}

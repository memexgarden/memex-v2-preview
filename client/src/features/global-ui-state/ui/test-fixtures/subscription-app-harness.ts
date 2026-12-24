import type { RealtimeChannel, RealtimeClient } from "@supabase/realtime-js";
import { expect, vi } from "vitest";
import { attachMemexAuthClient } from "@/features/auth/utils/data-client-auth";
import type { MemexAuthClientServiceInterface } from "@/features/auth/services/types";
import { ContentProcessingRealtimeService } from "@/features/page-interactions/services/content-processing-realtime-service";
import { accountOf } from "./content-save-server";
import {
  setupSharedContentScriptApp,
  type setupSharedReadApp,
} from "./shared-read-app";

const PAGE_URL = "https://www.slatestarcodexabridged.com/Meditations-On-Moloch";

type StatusListener = (status: string, error?: Error) => void;

/**
 * Gives the database client a Realtime double, because PGlite has no Realtime
 * server. The Realtime Services stay real.
 */
export function connectRealtime({
  db,
  first,
  services,
}: Pick<
  Awaited<ReturnType<typeof setupSharedReadApp>>,
  "db" | "first" | "services"
>) {
  const channels: {
    topic: string;
    isOpen: boolean;
    emitStatus: StatusListener;
  }[] = [];
  const opened = new Map<RealtimeChannel, (typeof channels)[number]>();
  const realtime: Pick<RealtimeClient, "setAuth" | "channel"> = {
    setAuth: async () => {},
    channel(topic) {
      const handle = { topic, isOpen: true, emitStatus: (() => {}) as never };
      const channel = {
        on: () => channel,
        subscribe(listener: StatusListener) {
          Object.assign(handle, { emitStatus: listener });
          if (topic.startsWith("user-content-changes:")) listener("SUBSCRIBED");
          return channel;
        },
      } as unknown as RealtimeChannel;
      opened.set(channel, handle);
      channels.push(handle);
      return channel;
    },
  };
  Object.assign(db, {
    loadRealtime: async () => realtime,
    removeChannel: async (channel: RealtimeChannel) => {
      opened.get(channel)!.isOpen = false;
      return "ok" as const;
    },
  });
  attachMemexAuthClient(db, {
    getSession: async () => first,
  } as unknown as MemexAuthClientServiceInterface);
  services.contentProcessingRealtime = new ContentProcessingRealtimeService({
    db,
    getServices: () => services,
  } as never);
  return {
    channels,
    openChannels: () => channels.filter(({ isOpen }) => isOpen),
  };
}

/**
 * A content script with the real background, Realtime Services and database.
 * The save function is a double that stores the processing request of the page.
 */
export async function setupSubscriptionApp(options?: { fetchFails?: boolean }) {
  const app = await setupSharedContentScriptApp({
    url: PAGE_URL,
    initialize: false,
  });
  const { cloud, contentExtraction, db, paths, services, sql } = app;
  contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Meditations On Moloch</p></body></html>",
    innerText: "Meditations On Moloch",
  });

  const { channels, openChannels } = connectRealtime(app);

  cloud.setMockResponse(
    "save-content-entity",
    async (input: object, call?: { accessToken?: string }) => {
      const session = await services.auth.getCurrentSession();
      const { rows } = await sql.query<{ id: string }>(
        "insert into public.content_processing_requests(user_id,content_type,original_payload) values ($1,'web',$2) returning id",
        [
          accountOf(call?.accessToken ?? session?.accessToken),
          JSON.stringify(input),
        ],
      );
      const [{ id }] = rows;
      if (options?.fetchFails)
        await sql.query(
          "update public.content_processing_requests set overall_status='failed', fetch_status='failed', auto_tagging_status='failed', last_error_stage='fetch', last_error_message='Fetch failed' where id=$1",
          [id],
        );
      return { ok: true, processingRequestId: id };
    },
  );

  return {
    ...app,
    channels,
    openChannels,
    requestsTo: (path: string) => paths.filter((name) => name === path).length,
    processingChannel: async () => {
      const find = () =>
        channels.find(({ topic }) =>
          topic.startsWith("content-processing-request:"),
        );
      await expect.poll(find).toBeDefined();
      return find()!;
    },
    /** Fails each later request to these paths. Returns the failed paths. */
    breakConnection: (broken: string[]) => {
      const failed: string[] = [];
      const { fetch } = db["rest"];
      if (!fetch) throw new Error("Expected the fetch of the database client");
      vi.spyOn(db["rest"], "fetch").mockImplementation((input, init) => {
        const path = new URL(String(input)).pathname.split("/").at(-1)!;
        if (!broken.includes(path)) return fetch(input, init);
        failed.push(path);
        return Promise.reject(new Error("The connection failed"));
      });
      return failed;
    },
  };
}

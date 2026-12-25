import { expect, onTestFinished, vi } from "vitest";
import { createServerClient, type setupSharedReadApp } from "./shared-read-app";

type SharedReadApp = Awaited<ReturnType<typeof setupSharedReadApp>>;
export type CloudInput = Record<string, unknown>;
type CloudCall = (
  name: string,
  input: CloudInput,
  options?: { accessToken?: string; signal?: AbortSignal },
) => Promise<unknown>;
type Stage = "request" | "answer";

/** The account that the server finds for the token of a request. */
export function accountOf(accessToken?: string): string {
  if (!accessToken) throw new Error("The request has no account");
  const claims = Buffer.from(accessToken.split(".")[1], "base64url");
  return JSON.parse(claims.toString()).sub;
}

/** A real image of one pixel. The server refuses other bytes. */
export const ONE_PIXEL_PNG = {
  bytes:
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  mimeType: "image/png",
};

/**
 * Records the calls of the cloud functions and holds them for a test. The saves
 * go on to the real server when the test file calls `runOnTestServer`. A
 * request without a token gets the one of the session that is active when it is
 * sent.
 */
export function watchCloudCalls({
  cloud,
  sql,
  services,
}: Pick<SharedReadApp, "cloud" | "sql" | "services">) {
  const calls: string[] = [];
  const holds: {
    stage: Stage;
    name: string;
    index: number;
    run: (input: CloudInput) => Promise<void>;
  }[] = [];

  type HeldRequest = {
    input: CloudInput;
    accessToken?: string;
    signal?: AbortSignal;
    release: () => void;
    fail: (error: Error) => void;
  };
  const queues = new Map<string, HeldRequest[]>();

  const callServer = cloud.call as CloudCall;
  const callFunction: CloudCall = async (name, input, options) => {
    calls.push(name);
    const index = calls.filter((call) => call === name).length;
    const wait = (stage: Stage) =>
      holds
        .find(
          (hold) =>
            hold.stage === stage && hold.name === name && hold.index === index,
        )
        ?.run(input);
    const accessToken =
      options?.accessToken ??
      (await services.auth.getCurrentSession())?.accessToken;
    await wait("request");
    const queue = queues.get(name);
    if (queue) {
      const sent = Promise.withResolvers<void>();
      onTestFinished(() => sent.reject(new Error("The test ended")));
      queue.push({
        input,
        accessToken,
        signal: options?.signal,
        release: sent.resolve,
        fail: sent.reject,
      });
      await sent.promise;
    }
    options?.signal?.throwIfAborted();
    const answer = await callServer(name, input, { ...options, accessToken });
    await wait("answer");
    return answer;
  };
  vi.spyOn(cloud, "callFunction").mockImplementation(callFunction as never);
  vi.spyOn(cloud, "call").mockImplementation(callFunction as never);

  const hold = (stage: Stage, name: string, index: number) => {
    const reached = Promise.withResolvers<CloudInput>();
    const release = Promise.withResolvers<void>();
    onTestFinished(() => release.resolve());
    holds.push({
      stage,
      name,
      index,
      run: (input) => {
        reached.resolve(input);
        return release.promise;
      },
    });
    return {
      reached: reached.promise,
      release: release.resolve,
      fail: release.reject,
    };
  };
  /** Holds each request of a function until the test sends it or fails it. */
  const holdEach = (name: string) => {
    const requests: HeldRequest[] = [];
    queues.set(name, requests);
    return {
      requests,
      async next(index = 0) {
        await expect
          .poll(() => requests.length, { timeout: 10_000 })
          .toBeGreaterThan(index);
        return requests[index];
      },
      /** Later requests go to the server at once. */
      stop: () => queues.delete(name),
    };
  };
  /** The content that the database has for the account. */
  const saved = async (userId: string) => {
    const { rows } = await sql.query<{
      entryId: string;
      id: string;
      type: string;
      externalId: string | null;
      metadata: Record<string, unknown>;
    }>(
      'select u.id as "entryId", c.id, c.type, c.external_id as "externalId", c.metadata from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 order by c.type::text',
      [userId],
    );
    return rows;
  };

  /** The files of the server with the ID of an account or a content in their path. */
  const storedFiles = async (ownerId: string) => {
    const { rows } = await sql.query<{ bucket: string; name: string }>(
      "select bucket_id as bucket, name from storage.objects where name like $1 order by name",
      [`%${ownerId}%`],
    );
    const { storage } = createServerClient();
    return Promise.all(
      rows.map(async ({ bucket, name }) => {
        const { data, error } = await storage.from(bucket).download(name);
        if (error) throw error;
        const bytes = Buffer.from(await data.arrayBuffer()).toString("base64");
        return { name, bytes, mimeType: data.type };
      }),
    );
  };

  /**
   * The database refuses content with this text, after the server took the
   * request. The returned function ends that.
   */
  const refuseText = async (text: string) => {
    await sql.exec(`
      create or replace function public.refuse_text() returns trigger language plpgsql as $$
      begin
        if new.metadata::text like '%${text}%' then raise exception 'disk full'; end if;
        return new;
      end $$;
      create or replace trigger refuse_text before insert or update on public.content_entities
        for each row execute function public.refuse_text();`);
    return () =>
      sql.exec("drop trigger refuse_text on public.content_entities");
  };

  return {
    calls,
    refuseText,
    storedFiles,
    holdEach,
    /** Holds a request before the server handles it. */
    holdRequest: (name: string, index = 1) => hold("request", name, index),
    /** Holds the answer of a request that the server has already handled. */
    holdAnswer: (name: string, index = 1) => hold("answer", name, index),
    saved,
    savedTypes: async (userId: string) =>
      (await saved(userId)).map(({ type }) => type),
  };
}

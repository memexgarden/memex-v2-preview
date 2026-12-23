import { Effect } from "effect";
import type { CommonClientServiceDeps } from "@/features/core/live/services/types";
import { isRealtimeEnabled } from "@/features/core/utils/api-url";
import {
  getRealtimeSession,
  loadRealtime,
} from "@/features/core/live/setup/realtime-subscription";
import type { RealtimeChannel } from "@supabase/realtime-js";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import type {
  ContentChangesRealtimeServiceInterface,
  ContentChangesRealtimeUpdate,
} from "./types";

// Sent by private.broadcast_user_content_changes in the database.
const TOPIC_PREFIX = "user-content-changes:";
const CHANGE_EVENT = "content_entities_changed";
// Realtime returns at most this many messages per replay.
const REPLAY_LIMIT = 25;
// A dead socket shows up only after missed heartbeats, so a replay starts
// this much earlier than the moment the client noticed it.
const REPLAY_MARGIN_MS = 60_000;
// Realtime keeps broadcasts for about three days; older gaps reload instead.
const REPLAY_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
// A page hidden this long may have lost its socket without noticing.
const HIDDEN_REJOIN_MS = 10_000;
const BATCH_DELAY_MS = 150;
const MAX_RETRY_DELAY_MS = 30_000;
const SEEN_MESSAGE_LIMIT = 500;
const MAX_REMEMBERED_USERS = 8;

type Session = {
  userId: string;
  onUpdate(update: ContentChangesRealtimeUpdate): void;
  runSubscriptionTask: Parameters<
    ContentChangesRealtimeServiceInterface["start"]
  >[0]["runSubscriptionTask"];
  onLeave: Parameters<
    ContentChangesRealtimeServiceInterface["start"]
  >[0]["onLeave"];
  cancelJoin?: () => void;
  channel?: RealtimeChannel;
  cancelRetry?: () => void;
  retryCount: number;
  /** Joined and receiving changes as they happen. */
  isLive: boolean;
  /** Reference time for replay. Replay starts one minute before it. */
  receivedUntil: number;
  hiddenAt: number | null;
  seenMessageIds: Set<string>;
  pendingEntityIds: Set<string>;
  cancelBatch?: () => void;
  removeVisibilityListener?: () => void;
};

type ParsedMessage =
  | { id: string | null; replayed: boolean; entityIds: string[] }
  | { id: string | null; replayed: boolean; overflow: true };

function parseMessage(message: unknown): ParsedMessage | null {
  if (!message || typeof message !== "object") return null;
  const { payload, meta } = message as { payload?: unknown; meta?: unknown };
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const metaRecord =
    meta && typeof meta === "object" ? (meta as Record<string, unknown>) : {};
  const id =
    typeof metaRecord.id === "string"
      ? metaRecord.id
      : typeof record.id === "string"
        ? record.id
        : null;
  const replayed = metaRecord.replayed === true;
  if (record.overflow === true) {
    return { id, replayed, overflow: true };
  }
  if (
    !Array.isArray(record.entityIds) ||
    !record.entityIds.every((entityId) => typeof entityId === "string")
  ) {
    return null;
  }
  return { id, replayed, entityIds: record.entityIds };
}

export class ContentChangesRealtimeService implements ContentChangesRealtimeServiceInterface {
  private session: Session | null = null;
  private readonly lastReceivedUntilByUserId = new Map<string, number>();

  constructor(
    private readonly deps: CommonClientServiceDeps & {
      db: CommonDataClient;
    },
  ) {}

  start(
    params: Parameters<ContentChangesRealtimeServiceInterface["start"]>[0],
  ): void {
    if (!isRealtimeEnabled()) return;
    if (this.session?.userId === params.userId) {
      this.session.onUpdate = params.onUpdate;
      return;
    }
    this.stop();
    for (const existingUserId of this.lastReceivedUntilByUserId.keys()) {
      if (existingUserId !== params.userId) {
        this.lastReceivedUntilByUserId.delete(existingUserId);
      }
    }
    const previousReceivedUntil = this.lastReceivedUntilByUserId.get(
      params.userId,
    );
    const session: Session = {
      userId: params.userId,
      onUpdate: params.onUpdate,
      runSubscriptionTask: params.runSubscriptionTask,
      onLeave: params.onLeave,
      retryCount: 0,
      isLive: false,
      // Replays what changed while the client loaded its data or while it
      // was stopped (for example during a hidden or idle pause).
      receivedUntil: previousReceivedUntil ?? Date.now(),
      hiddenAt: null,
      seenMessageIds: new Set(),
      pendingEntityIds: new Set(),
    };
    this.session = session;
    session.removeVisibilityListener = this.listenToVisibility(session);
    this.join(session);
  }

  stop(): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    const receivedUntil = session.isLive
      ? (session.hiddenAt ?? Date.now())
      : session.receivedUntil;
    this.rememberReceivedUntil(session.userId, receivedUntil);
    session.cancelJoin?.();
    session.removeVisibilityListener?.();
    session.cancelRetry?.();
    session.cancelBatch?.();
    this.leave(session);
  }

  private rememberReceivedUntil(userId: string, receivedUntil: number): void {
    this.lastReceivedUntilByUserId.delete(userId);
    this.lastReceivedUntilByUserId.set(userId, receivedUntil);
    while (this.lastReceivedUntilByUserId.size > MAX_REMEMBERED_USERS) {
      const oldest = this.lastReceivedUntilByUserId.keys().next().value;
      if (oldest === undefined) break;
      this.lastReceivedUntilByUserId.delete(oldest);
    }
  }

  private isCurrent(session: Session): boolean {
    return this.session === session;
  }

  private removeChannel(
    channel: RealtimeChannel,
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: () => this.deps.db.removeChannel(channel),
      catch: (error) => error,
    }).pipe(Effect.asVoid);
  }

  private leave(session: Session): void {
    const channel = session.channel;
    if (!channel) return;
    session.channel = undefined;
    session.onLeave(this.removeChannel(channel), (error) => {
      if (!this.isCurrent(session)) return;
      this.deps.getServices().errorHandling.captureError(error, {
        context: "content changes Realtime channel removal",
        errorClass: "yellow",
      });
    });
  }

  private rejoin(session: Session): void {
    if (!this.isCurrent(session)) return;
    this.leave(session);
    session.cancelRetry?.();
    session.cancelRetry = undefined;
    this.join(session);
  }

  // A page that comes back after a while rejoins, so a socket that died in
  // the background does not wait for missed heartbeats to replay. A service
  // worker has no document and relies on the socket's own reconnect.
  private listenToVisibility(session: Session): (() => void) | undefined {
    const document = globalThis.document;
    if (!document) return undefined;
    const onVisibilityChange = () => {
      if (!this.isCurrent(session)) return;
      if (document.visibilityState === "hidden") {
        session.hiddenAt = Date.now();
        return;
      }
      const hiddenAt = session.hiddenAt;
      session.hiddenAt = null;
      if (hiddenAt == null || Date.now() - hiddenAt < HIDDEN_REJOIN_MS) {
        return;
      }
      this.markNotLive(session, hiddenAt);
      this.rejoin(session);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }

  private markNotLive(session: Session, receivedUntil: number): void {
    if (!session.isLive) return;
    session.isLive = false;
    session.receivedUntil = receivedUntil;
  }

  private schedule({
    session,
    delay,
    callback,
  }: {
    session: Session;
    delay: number;
    callback: () => void;
  }) {
    return session.runSubscriptionTask(
      Effect.delay(Effect.sync(callback), delay),
      (error) => {
        this.deps.getServices().errorHandling.captureError(error, {
          context: "content changes Realtime timer",
          errorClass: "yellow",
        });
      },
    );
  }

  private scheduleRetry(session: Session): void {
    if (!this.isCurrent(session) || session.cancelRetry) return;
    const delay = Math.min(MAX_RETRY_DELAY_MS, 1_000 * 2 ** session.retryCount);
    session.retryCount += 1;
    session.cancelRetry = this.schedule({
      session,
      delay,
      callback: () => {
        session.cancelRetry = undefined;
        if (this.isCurrent(session)) this.join(session);
      },
    });
  }

  private requestResync(session: Session): void {
    session.pendingEntityIds.clear();
    session.cancelBatch?.();
    session.cancelBatch = undefined;
    session.onUpdate({ type: "resyncRequired" });
  }

  private queueEntityIds(session: Session, entityIds: string[]): void {
    for (const entityId of entityIds) session.pendingEntityIds.add(entityId);
    if (session.cancelBatch || session.pendingEntityIds.size === 0) return;
    session.cancelBatch = this.schedule({
      session,
      delay: BATCH_DELAY_MS,
      callback: () => {
        session.cancelBatch = undefined;
        if (!this.isCurrent(session)) return;
        const changedIds = [...session.pendingEntityIds];
        session.pendingEntityIds.clear();
        session.onUpdate({ type: "changed", entityIds: changedIds });
      },
    });
  }

  private rememberMessage(session: Session, id: string | null): boolean {
    if (id == null) return true;
    if (session.seenMessageIds.has(id)) return false;
    session.seenMessageIds.add(id);
    if (session.seenMessageIds.size > SEEN_MESSAGE_LIMIT) {
      const oldest = session.seenMessageIds.values().next().value;
      if (oldest !== undefined) session.seenMessageIds.delete(oldest);
    }
    return true;
  }

  private join(session: Session): void {
    session.cancelJoin?.();
    session.cancelJoin = session.runSubscriptionTask(
      this.openChannel(session),
      (error) => {
        if (!this.isCurrent(session)) return;
        this.leave(session);
        this.deps.getServices().errorHandling.captureError(error, {
          context: "content changes Realtime subscription",
          errorClass: "yellow",
        });
        this.scheduleRetry(session);
      },
    );
  }

  private openChannel(session: Session): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const realtime = yield* Effect.tryPromise({
        try: () => loadRealtime(this.deps.db),
        catch: (error) => error,
      });
      const auth = yield* Effect.tryPromise({
        try: () => getRealtimeSession(this.deps.db),
        catch: (error) => error,
      });
      if (!auth?.access_token || auth.user.id !== session.userId) {
        return yield* Effect.fail(
          new Error(
            "No authenticated session available for the content changes Realtime subscription.",
          ),
        );
      }
      yield* Effect.tryPromise({
        try: () => realtime.setAuth(auth.access_token),
        catch: (error) => error,
      });
      if (!this.isCurrent(session) || session.channel) return;

      const replaySince = session.receivedUntil - REPLAY_MARGIN_MS;
      const canReplay = Date.now() - replaySince <= REPLAY_WINDOW_MS;
      if (!canReplay) {
        this.requestResync(session);
        if (!this.isCurrent(session)) return;
      }
      const channel = realtime.channel(TOPIC_PREFIX + session.userId, {
        config: {
          private: true,
          ...(canReplay
            ? {
                broadcast: {
                  replay: {
                    since: replaySince,
                    limit: REPLAY_LIMIT,
                  },
                },
              }
            : {}),
        },
      });
      session.channel = channel;
      let replayedCount = 0;
      channel.on("broadcast", { event: CHANGE_EVENT }, (message) => {
        if (!this.isCurrent(session) || session.channel !== channel) {
          return;
        }
        const parsed = parseMessage(message);
        if (!parsed) {
          this.deps
            .getServices()
            .errorHandling.captureError(
              new Error("Invalid content changes Realtime message."),
              {
                context: "content changes Realtime message",
                errorClass: "yellow",
              },
            );
          return;
        }
        if (parsed.replayed) {
          replayedCount += 1;
          // A full replay may have left messages out.
          if (replayedCount === REPLAY_LIMIT) {
            this.requestResync(session);
          }
        }
        if (!this.rememberMessage(session, parsed.id)) return;
        if ("overflow" in parsed) {
          this.requestResync(session);
          return;
        }
        this.queueEntityIds(session, parsed.entityIds);
      });

      channel.subscribe((status, error) => {
        if (!this.isCurrent(session) || session.channel !== channel) {
          return;
        }
        if (status === "SUBSCRIBED") {
          session.retryCount = 0;
          session.isLive = true;
          return;
        }
        if (
          status !== "CHANNEL_ERROR" &&
          status !== "TIMED_OUT" &&
          status !== "CLOSED"
        ) {
          return;
        }
        this.markNotLive(session, Date.now());
        this.leave(session);
        this.deps
          .getServices()
          .errorHandling.captureError(
            new Error(
              error?.message
                ? `Content changes Realtime subscription failed: ${status}: ${error.message}`
                : `Content changes Realtime subscription failed: ${status}`,
              { cause: error },
            ),
            {
              context: "content changes Realtime subscription",
              errorClass: "yellow",
            },
          );
        this.scheduleRetry(session);
      });
    });
  }
}

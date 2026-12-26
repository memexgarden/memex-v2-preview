import { Cause, Effect, Exit } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { Services } from "~/features/core/types";
import {
  canonicalMobileBackendOrigin,
  nativeAuthIssuerMatchesBackend,
} from "~/features/core/utils/backend-origin";
import { getJwtIssuer, getJwtSubject } from "~/features/core/utils/jwt";
import type { QueuedLinkSave, WelcomeStorageInterface } from "../storage/types";
import type {
  LinkSaveQueueAuth,
  LinkSaveQueueEvent,
  LinkSaveQueueRemoteInterface,
  LinkSaveQueueSnapshot,
} from "./types";

function sameQueueItems(left: QueuedLinkSave[], right: QueuedLinkSave[]) {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((item, index) => item === right[index]))
  );
}

interface LinkSaveQueueBackgroundDependencies {
  storage: Pick<
    WelcomeStorageInterface,
    "readLinkSaveQueue" | "writeLinkSaveQueue"
  >;
  services: Pick<
    Services,
    | "welcomeCloud"
    | "nativeOAuth"
    | "nativeRuntime"
    | "appLifecycle"
    | "errorHandling"
  >;
}

export class LinkSaveQueueBackgroundLogic extends Logic<
  LinkSaveQueueBackgroundDependencies,
  Record<string, never>
> {
  readonly remoteInterface: LinkSaveQueueRemoteInterface = {
    enqueue: this.enqueue.bind(this),
    retry: this.retry.bind(this),
    resume: this.resume.bind(this),
    configureAuth: (auth) => {
      this.auth = auth;
      if (auth) {
        this.resolveAuthConnection?.();
        this.authConnectionPromise = null;
        this.resolveAuthConnection = null;
      }
    },
    getSnapshot: this.getSnapshot.bind(this),
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    },
  };

  private items: QueuedLinkSave[] = [];
  private snapshot: LinkSaveQueueSnapshot = { items: [], error: null };
  private lastNotifiedSnapshot = this.snapshot;
  private snapshotSource = this.items;
  private snapshotUserId: string | null = null;
  private loaded = false;
  private writes = Promise.resolve();
  private running = false;
  private auth: LinkSaveQueueAuth | null = null;
  private authConnectionPromise: Promise<void> | null = null;
  private resolveAuthConnection: (() => void) | null = null;
  private error: string | null = null;
  private listeners = new Set<(event: LinkSaveQueueEvent) => void>();
  private readonly apiUrl: string;

  constructor(deps: LinkSaveQueueBackgroundDependencies) {
    super({ deps, initialState: {} });
    this.apiUrl = canonicalMobileBackendOrigin(
      deps.services.nativeRuntime.getNativeMobileApiUrl(),
    );
    deps.services.appLifecycle.subscribeWhenActive(() => this.resume());
  }

  private emit(event: LinkSaveQueueEvent) {
    for (const listener of this.listeners) listener(event);
  }

  private get userId() {
    const session = this.session;
    return session ? getJwtSubject(session.accessToken) : null;
  }

  private owns(item: QueuedLinkSave, userId = this.userId) {
    return (
      item.userId === userId &&
      canonicalMobileBackendOrigin(item.apiUrl) === this.apiUrl
    );
  }

  getSnapshot(): LinkSaveQueueSnapshot {
    const userId = this.items.length ? this.userId : null;
    let items = this.snapshot.items;
    if (this.items !== this.snapshotSource || userId !== this.snapshotUserId) {
      const visible = this.items.filter((item) => this.owns(item, userId));
      if (!sameQueueItems(items, visible)) items = visible;
      this.snapshotSource = this.items;
      this.snapshotUserId = userId;
    }
    if (items !== this.snapshot.items || this.error !== this.snapshot.error) {
      this.snapshot = { items, error: this.error };
    }
    return this.snapshot;
  }

  private notifyIfChanged() {
    const snapshot = this.getSnapshot();
    if (snapshot === this.lastNotifiedSnapshot) return;
    this.lastNotifiedSnapshot = snapshot;
    this.emit({ type: "changed" });
  }

  private get session() {
    const session = this.auth?.getSession();
    return session && this.matchesBackend(session) ? session : null;
  }

  private matchesBackend(session: AuthSessionPayload) {
    return nativeAuthIssuerMatchesBackend(
      getJwtIssuer(session.accessToken),
      this.apiUrl,
    );
  }

  private waitForAuthConnection() {
    return Effect.gen({ self: this }, function* () {
      while (!this.auth) {
        this.authConnectionPromise ??= new Promise<void>((resolve) => {
          this.resolveAuthConnection = resolve;
        });
        const connected = this.authConnectionPromise;
        yield* Effect.promise(() => connected);
      }
    });
  }

  private reportFailure(
    operation: "storage" | "send" | "drain",
    error: unknown,
  ) {
    return Effect.sync(() => {
      this.deps.services.errorHandling.captureError(error, {
        context: `mobile-link-save-queue:${operation}`,
        errorClass: operation === "send" ? "yellow" : "red",
      });
    });
  }

  // Serialize disk mutations, never the network request. A new share can be
  // persisted immediately even while an older link is being sent.
  private update(change: (items: QueuedLinkSave[]) => QueuedLinkSave[]) {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        const previous = this.writes;
        let release!: () => void;
        this.writes = new Promise<void>((resolve) => {
          release = resolve;
        });
        yield* Effect.promise(() => previous);
        const result = yield* Effect.exit(this.persist(change)).pipe(
          Effect.ensuring(Effect.sync(release)),
        );
        if (Exit.isFailure(result)) {
          const error = Cause.squash(result.cause);
          this.error = `Could not update saved links on this device: ${error instanceof Error ? error.message : String(error)}`;
          yield* this.reportFailure("storage", error);
          this.notifyIfChanged();
          return yield* Effect.fail(error);
        }
      }),
    );
  }

  private persist(change: (items: QueuedLinkSave[]) => QueuedLinkSave[]) {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        if (!this.loaded) {
          this.items = yield* Effect.tryPromise({
            try: () => this.deps.storage.readLinkSaveQueue(),
            catch: (error) => error,
          });
          this.loaded = true;
        }
        const next = change(this.items);
        if (!sameQueueItems(this.items, next)) {
          yield* Effect.tryPromise({
            try: () => this.deps.storage.writeLinkSaveQueue(next),
            catch: (error) => error,
          });
          this.items = next;
        }
        this.error = null;
        this.notifyIfChanged();
      }),
    );
  }

  enqueue(params: { id: string; url: string }) {
    return runBoundaryEffect(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          // A cold-start share can arrive before the shared-session provider connects.
          yield* this.waitForAuthConnection();
          const userId = this.userId;
          if (!userId)
            return yield* Effect.fail(
              new Error("Sign in before saving this link."),
            );
          yield* this.update((items) =>
            items.some((item) => item.id === params.id)
              ? items
              : [
                  ...items,
                  {
                    ...params,
                    userId,
                    apiUrl: this.apiUrl,
                    createdAt: Date.now(),
                    status: "pending",
                  },
                ],
          );
          this.resume();
        }),
      ),
    );
  }

  retry(id: string) {
    return runBoundaryEffect(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          yield* this.update((items) =>
            items.map((item) =>
              item.id === id && this.owns(item) && item.status === "failed"
                ? { ...item, status: "pending" }
                : item,
            ),
          );
          this.resume();
        }),
      ),
    );
  }

  resume() {
    // A session change can hide or reveal items without a disk mutation.
    this.notifyIfChanged();
    if (this.running || !this.session) return;
    this.running = true;
    // update reports storage failures. Unexpected defects still need a report.
    void runBoundaryEffect(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const result = yield* Effect.exit(Effect.result(this.drain()));
          this.running = false;
          if (Exit.isFailure(result)) {
            yield* this.reportFailure("drain", Cause.squash(result.cause));
          }
        }),
      ),
    );
  }

  private drain() {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        yield* this.update((items) =>
          items.map((item) =>
            this.owns(item) && item.status === "sending"
              ? { ...item, status: "pending" }
              : item,
          ),
        );
        while (this.session) {
          const item = this.items.find(
            (entry) => this.owns(entry) && entry.status === "pending",
          );
          if (!item) break;
          yield* this.update((items) =>
            items.map((entry) =>
              entry.id === item.id ? { ...entry, status: "sending" } : entry,
            ),
          );
          const sent = yield* Effect.exit(this.send(item));
          if (Exit.isFailure(sent)) {
            const error = Cause.squash(sent.cause);
            yield* this.reportFailure("send", error);
            yield* this.update((items) =>
              items.map((entry) =>
                entry.id === item.id
                  ? {
                      ...entry,
                      status: "failed",
                      error:
                        error instanceof Error ? error.message : String(error),
                    }
                  : entry,
              ),
            );
          }
        }
      }),
    );
  }

  private send(item: QueuedLinkSave) {
    return Effect.uninterruptible(
      Effect.gen({ self: this }, function* () {
        let session = this.session;
        if (!session || !this.owns(item)) {
          yield* this.update((items) =>
            items.map((entry) =>
              entry.id === item.id ? { ...entry, status: "pending" } : entry,
            ),
          );
          return;
        }
        if (
          !session.expiresAt ||
          session.expiresAt * 1000 <= Date.now() + 60_000
        ) {
          const previous = session;
          const refreshed = yield* Effect.tryPromise({
            try: () => this.refreshSession(previous),
            catch: (error) => error,
          });
          if (this.session !== session) {
            yield* this.update((items) =>
              items.map((entry) =>
                entry.id === item.id ? { ...entry, status: "pending" } : entry,
              ),
            );
            return;
          }
          if (
            getJwtSubject(refreshed.accessToken) !== item.userId ||
            !this.matchesBackend(refreshed)
          ) {
            return yield* Effect.fail(
              new Error(
                "Your sign-in changed. Sign in to the account that saved this link, then retry.",
              ),
            );
          }
          if (!this.auth?.acceptRefresh(session, refreshed)) {
            yield* this.update((items) =>
              items.map((entry) =>
                entry.id === item.id ? { ...entry, status: "pending" } : entry,
              ),
            );
            return;
          }
          session = refreshed;
        }
        const authSession = session;
        const receipt = yield* Effect.tryPromise({
          try: () =>
            this.deps.services.welcomeCloud.saveContentEntity({
              url: item.url,
              authSession,
              functionsUrl:
                this.deps.services.nativeRuntime.getNativeMobileFunctionsUrl(),
              publishableKey:
                this.deps.services.nativeRuntime.getNativeMobilePublishableKey(),
              timeoutMs: 30_000,
            }),
          catch: (error) => error,
        });
        yield* this.update((items) =>
          items.filter((entry) => entry.id !== item.id),
        );
        this.emit({
          type: "sent",
          id: item.id,
          processingRequestId: receipt.processingRequestId,
        });
      }),
    );
  }

  private async refreshSession(session: AuthSessionPayload) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.deps.services.nativeOAuth.refreshAuthSession(session),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error(
                  "Sign-in verification timed out. Your link is kept on this device. Retry when you have a connection.",
                ),
              ),
            30_000,
          );
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}

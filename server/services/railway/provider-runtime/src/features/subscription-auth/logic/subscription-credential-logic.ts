import { Logic } from "@app/common/features/core/logic/logic";
import { Effect, type Fiber } from "effect";
import { randomUUID } from "node:crypto";
import { watch } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type AiRuntimeStorageInterface,
  type SubscriptionCredentialFilesInterface,
  type AiRuntimeConnectionCredential,
  IncompleteSubscriptionCredentialError,
  InvalidSubscriptionCredentialError,
} from "../../provider-state/types";
import {
  captureClaudeCredential,
  captureCodexCredential,
  captureMuseCredential,
  restoreNativeHomeBundle,
} from "../../core/utils/native-home-bundle";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { MUSE_AUTH_FILE } from "../../provider-execution/types";
import type {
  RefreshSubscriptionConnectionResult,
  SubscriptionCredentialLease,
  SubscriptionCredentialOwner,
  SubscriptionTokenRefreshServiceInterface,
} from "../types";
import { runLockedSubscriptionRefresh } from "../utils/locked-subscription-refresh";
import { removeObsoleteRecoveryFiles } from "../utils/remove-obsolete-recovery-files";
import {
  attempt,
  joinWithSignal,
} from "../utils/subscription-credential-helpers";
import { needsSubscriptionRefresh } from "../utils/subscription-refresh-policy";

const DEFAULT_PRE_CLI_REFRESH_LEAD_MS = 10 * 60_000;

type RefreshParams = Parameters<
  SubscriptionCredentialOwner["refreshIfNeeded"]
>[0];

interface SubscriptionCredentialLogicDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "claimSubscriptionRefresh"
    | "getConnectionCredential"
    | "listConnections"
    | "releaseSubscriptionRefresh"
    | "updateSubscriptionAuthWork"
  >;
  files: SubscriptionCredentialFilesInterface;
  refresher: SubscriptionTokenRefreshServiceInterface;
}

/** Independent native homes; credential writes are fenced by their read version. */
export class SubscriptionCredentialLogic
  extends Logic<SubscriptionCredentialLogicDeps, Record<string, never>>
  implements SubscriptionCredentialOwner
{
  private readonly shutdownController = new AbortController();
  private readonly active = new Set<AbortController>();
  private readonly inFlightRefreshes = new Map<
    string,
    Fiber.Fiber<RefreshSubscriptionConnectionResult, unknown>
  >();

  constructor(deps: SubscriptionCredentialLogicDeps) {
    super({ deps, initialState: {} });
  }

  hasActiveRefreshes(): boolean {
    return this.inFlightRefreshes.size > 0;
  }

  shutdown(): void {
    this.shutdownController.abort(
      new Error("Provider runtime is shutting down"),
    );
    for (const controller of this.active) {
      controller.abort(new Error("Provider runtime is shutting down"));
    }
  }

  /** `refreshIfNeeded` for the callers that work with Promises. */
  refreshConnectionIfNeeded(
    params: RefreshParams,
  ): Promise<RefreshSubscriptionConnectionResult> {
    return runRuntimeEffect(this.refreshIfNeeded(params));
  }

  /**
   * Single-flight OAuth token refresh for a subscription connection.
   * Coordinates both in-process callers and concurrent runtime replicas via a
   * Postgres row-locked claim so a single-use refresh token is never rotated
   * concurrently. Safe for both pre-CLI launch checks and scheduled keep-alive:
   * `keepAliveAfterMs` also refreshes a credential last persisted longer ago,
   * and is re-checked after the claim so replicas adopt each other's refresh.
   */
  refreshIfNeeded(
    params: RefreshParams,
  ): Effect.Effect<RefreshSubscriptionConnectionResult, unknown> {
    const { userId, connectionId, keepAliveAfterMs } = params;
    const force = params.force === true;
    const leadMs = params.refreshLeadMs ?? DEFAULT_PRE_CLI_REFRESH_LEAD_MS;
    const checkActive = Effect.try({
      try: () => {
        this.shutdownController.signal.throwIfAborted();
        params.signal?.throwIfAborted();
      },
      catch: (error) => error,
    });
    return Effect.gen({ self: this }, function* () {
      yield* checkActive;
      const initial =
        params.connectionCredential ??
        (yield* attempt(() =>
          this.deps.storage.getConnectionCredential(userId, connectionId),
        ));
      if (
        initial.connection.userId !== userId ||
        initial.connection.id !== connectionId
      ) {
        return yield* Effect.fail(
          new Error("Subscription credential account mismatch"),
        );
      }
      if (
        !needsSubscriptionRefresh(initial, { leadMs, keepAliveAfterMs, force })
      ) {
        return { credential: initial, refreshed: false };
      }

      while (true) {
        yield* checkActive;
        const existing = this.inFlightRefreshes.get(connectionId);
        if (existing) {
          const result = yield* joinWithSignal(existing, params.signal);
          if (
            !force ||
            result.refreshed ||
            !needsSubscriptionRefresh(result.credential, {
              leadMs,
              keepAliveAfterMs,
              force: false,
            })
          ) {
            return result;
          }
          continue;
        }
        // Detached, because the first caller can leave before the others.
        const flight = yield* Effect.forkDetach(
          runLockedSubscriptionRefresh({
            storage: this.deps.storage,
            files: this.deps.files,
            refresher: this.deps.refresher,
            shutdownSignal: this.shutdownController.signal,
            userId,
            connectionId,
            leadMs,
            keepAliveAfterMs,
            force,
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => this.inFlightRefreshes.delete(connectionId)),
            ),
          ),
        );
        this.inFlightRefreshes.set(connectionId, flight);
        return yield* joinWithSignal(flight, params.signal);
      }
    });
  }

  removeObsoleteRecoveryFiles(signal: AbortSignal): Effect.Effect<void> {
    return removeObsoleteRecoveryFiles({
      storage: this.deps.storage,
      files: this.deps.files,
      isRefreshing: (connectionId) => this.inFlightRefreshes.has(connectionId),
      signal,
    });
  }

  async acquire(params: {
    userId: string;
    connectionId: string;
    connectionCredential?: AiRuntimeConnectionCredential;
    forValidation?: boolean;
    prepare?: (path: string) => Promise<void>;
  }): Promise<SubscriptionCredentialLease> {
    this.shutdownController.signal.throwIfAborted();
    const leaseToken = randomUUID();
    const owner = {
      userId: params.userId,
      connectionId: params.connectionId,
      leaseToken,
    };
    const controller = new AbortController();
    this.active.add(controller);
    let watcher: ReturnType<typeof watch> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let queue = Promise.resolve();
    let failure: Error | undefined;
    const fail = (error: unknown) => {
      if (!failure) {
        console.warn(
          "[provider-runtime] subscription_credential_owner_failed",
          {
            connectionId: params.connectionId,
          },
        );
      }
      failure ??= error instanceof Error ? error : new Error(String(error));
      controller.abort(failure);
    };
    try {
      controller.signal.throwIfAborted();
      let stored =
        params.connectionCredential ??
        (await this.deps.storage.getConnectionCredential(
          params.userId,
          params.connectionId,
        ));
      if (
        stored.connection.userId !== params.userId ||
        stored.connection.id !== params.connectionId
      ) {
        throw new Error("Subscription credential account mismatch");
      }
      const provider = stored.connection.provider;
      if (
        stored.connection.authMode !== "subscription" ||
        (provider !== "codex" && provider !== "claude" && provider !== "muse")
      ) {
        throw new Error(
          "Connection does not support managed subscription credentials",
        );
      }
      const fileName =
        provider === "codex"
          ? "auth.json"
          : provider === "muse"
            ? MUSE_AUTH_FILE
            : ".credentials.json";
      const capture =
        provider === "codex"
          ? captureCodexCredential
          : provider === "muse"
            ? captureMuseCredential
            : captureClaudeCredential;
      if (stored.credentialWorkId) {
        // Preserve a rotation left by the old serialized runtime during
        // cutover. The version check elects a writer without a lease.
        const previousPath = this.deps.files.directory(
          params.userId,
          params.connectionId,
          stored.credentialWorkId,
        );
        const recovered = await runRuntimeEffect(
          capture(await this.deps.files.read(previousPath), previousPath),
        );
        await this.deps.storage.updateSubscriptionAuthWork({
          ...owner,
          action: "commit",
          expectedVersion: stored.credentialVersion,
          credential: recovered,
        });
        stored = await this.deps.storage.getConnectionCredential(
          params.userId,
          params.connectionId,
        );
      }
      let superseded = false;
      let rejectedCredential: InvalidSubscriptionCredentialError | undefined;
      const commit = (workId: string, path: string) =>
        Effect.gen({ self: this }, function* () {
          if (failure) return yield* Effect.fail(failure);
          if (superseded) return;
          const credential = yield* capture(stored.credential, path).pipe(
            Effect.catchIf(
              (error) => error instanceof InvalidSubscriptionCredentialError,
              (error) =>
                Effect.sync(() => {
                  if (!rejectedCredential) {
                    console.warn(
                      "[provider-runtime] subscription_credential_capture_rejected",
                      {
                        connectionId: params.connectionId,
                        workId,
                        provider,
                        reason: error.message,
                      },
                    );
                  }
                  rejectedCredential = error;
                  return undefined;
                }),
            ),
          );
          if (credential === undefined) return;
          rejectedCredential = undefined;
          if (credential === stored.credential) return;
          yield* attempt(() =>
            this.deps.files.syncNativeCredential(path, fileName),
          );
          yield* attempt(() => this.deps.files.persist(path, credential));
          const version = yield* attempt(() =>
            this.deps.storage.updateSubscriptionAuthWork({
              ...owner,
              action: "commit",
              workId,
              expectedVersion: stored.credentialVersion,
              credential,
            }),
          );
          if (version < 0) {
            // Never rebase an old native home's writes onto another run's
            // credential version. A retry will load a fresh native home.
            superseded = true;
            console.warn(
              "[provider-runtime] subscription_credential_superseded",
              {
                connectionId: params.connectionId,
                workId,
              },
            );
            return;
          }
          stored = { ...stored, credential, credentialVersion: version };
          console.warn("[provider-runtime] subscription_credential_persisted", {
            connectionId: params.connectionId,
            workId,
            version,
          });
        });
      if (stored.connection.status !== "connected" && !params.forValidation) {
        throw new Error(`${provider} connection requires authentication`);
      }
      if (!params.forValidation) {
        const refreshed = await this.refreshConnectionIfNeeded({
          userId: params.userId,
          connectionId: params.connectionId,
          connectionCredential: stored,
          signal: controller.signal,
        });
        stored = refreshed.credential;
      }
      const workId = randomUUID();
      const path = this.deps.files.directory(
        params.userId,
        params.connectionId,
        workId,
      );
      await this.deps.files.prepare(path);
      await params.prepare?.(path);
      await restoreNativeHomeBundle(stored.credential, path);
      await this.deps.files.syncNativeCredential(path, fileName);
      await this.deps.files.persist(path, stored.credential);
      if (failure) throw failure;
      controller.signal.throwIfAborted();
      console.warn("[provider-runtime] subscription_credential_work_started", {
        connectionId: params.connectionId,
        workId,
        version: stored.credentialVersion,
      });
      let commitQueued = false;
      const schedule = () => {
        if (commitQueued) return;
        commitQueued = true;
        const next = queue.then(() => {
          commitQueued = false;
          return runRuntimeEffect(commit(workId, path));
        });
        queue = next.catch(fail);
      };
      watcher = watch(dirname(join(path, fileName)), (_event, filename) => {
        if (filename === null || filename.toString() === basename(fileName))
          schedule();
      });
      watcher.on("error", fail);
      poll = setInterval(schedule, 1_000);
      poll.unref();
      let closed = false;
      const flush = Effect.gen(function* () {
        schedule();
        yield* attempt(() => queue);
        if (failure) return yield* Effect.fail(failure);
        // No later read is certain here, so a caller must know of the loss.
        if (rejectedCredential instanceof IncompleteSubscriptionCredentialError)
          return yield* Effect.fail(rejectedCredential);
      });
      const markConnection = (action: "validate" | "invalidate") =>
        attempt(() =>
          this.deps.storage.updateSubscriptionAuthWork({
            ...owner,
            action,
            workId,
            expectedVersion: stored.credentialVersion,
          }),
        );
      const confirmCredential = Effect.gen(function* () {
        yield* commit(workId, path);
        if (rejectedCredential) return yield* Effect.fail(rejectedCredential);
        if (controller.signal.aborted)
          return yield* Effect.fail(controller.signal.reason);
        if (superseded) return;
        yield* markConnection("validate");
      });
      const requireReauthentication = Effect.gen(function* () {
        yield* flush;
        if (superseded) return;
        yield* markConnection("invalidate");
      });
      const close = Effect.gen({ self: this }, function* () {
        if (closed) return;
        closed = true;
        watcher?.close();
        if (poll) clearInterval(poll);
        const flushed = yield* Effect.exit(flush);
        yield* attempt(() => this.deps.files.remove(path)).pipe(
          Effect.ensuring(Effect.sync(() => this.active.delete(controller))),
        );
        return yield* flushed;
      });
      return {
        path,
        connection: stored.connection,
        credential: stored.credential,
        signal: controller.signal,
        flush: () => runRuntimeEffect(flush),
        confirmValidation: () => {
          const confirmation = queue.then(() =>
            runRuntimeEffect(confirmCredential),
          );
          queue = confirmation.catch((error) => {
            if (error instanceof InvalidSubscriptionCredentialError) return;
            fail(error);
          });
          return confirmation;
        },
        requireReauthentication: () =>
          runRuntimeEffect(requireReauthentication),
        close: () => runRuntimeEffect(close),
      };
    } catch (error) {
      watcher?.close();
      if (poll) clearInterval(poll);
      this.active.delete(controller);
      throw error;
    }
  }
}

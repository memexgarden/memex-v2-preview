import { Logic } from "@app/common/features/core/logic/logic";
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
import { MUSE_AUTH_FILE } from "../../provider-execution/types";
import type {
  RefreshSubscriptionConnectionResult,
  SubscriptionCredentialLease,
  SubscriptionCredentialOwner,
  SubscriptionTokenRefreshServiceInterface,
} from "../types";
import { runLockedSubscriptionRefresh } from "../utils/locked-subscription-refresh";
import { awaitWithSignal } from "../utils/subscription-credential-helpers";
import { needsSubscriptionRefresh } from "../utils/subscription-refresh-policy";

const DEFAULT_PRE_CLI_REFRESH_LEAD_MS = 10 * 60_000;

interface SubscriptionCredentialLogicDeps {
  storage: Pick<
    AiRuntimeStorageInterface,
    | "claimSubscriptionRefresh"
    | "getConnectionCredential"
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
    Promise<RefreshSubscriptionConnectionResult>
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

  /**
   * Single-flight OAuth token refresh for a subscription connection.
   * Coordinates both in-process callers and concurrent runtime replicas via a
   * Postgres row-locked claim so a single-use refresh token is never rotated
   * concurrently. Safe for both pre-CLI launch checks and scheduled keep-alive:
   * `keepAliveAfterMs` also refreshes a credential last persisted longer ago,
   * and is re-checked after the claim so replicas adopt each other's refresh.
   */
  async refreshConnectionIfNeeded(params: {
    userId: string;
    connectionId: string;
    connectionCredential?: AiRuntimeConnectionCredential;
    refreshLeadMs?: number;
    keepAliveAfterMs?: number;
    force?: boolean;
    signal?: AbortSignal;
  }): Promise<RefreshSubscriptionConnectionResult> {
    this.shutdownController.signal.throwIfAborted();
    params.signal?.throwIfAborted();
    const leadMs = params.refreshLeadMs ?? DEFAULT_PRE_CLI_REFRESH_LEAD_MS;
    const initial =
      params.connectionCredential ??
      (await this.deps.storage.getConnectionCredential(
        params.userId,
        params.connectionId,
      ));
    if (
      initial.connection.userId !== params.userId ||
      initial.connection.id !== params.connectionId
    ) {
      throw new Error("Subscription credential account mismatch");
    }
    if (
      !needsSubscriptionRefresh(initial, {
        leadMs,
        keepAliveAfterMs: params.keepAliveAfterMs,
        force: params.force === true,
      })
    ) {
      return { credential: initial, refreshed: false };
    }

    while (true) {
      this.shutdownController.signal.throwIfAborted();
      params.signal?.throwIfAborted();
      const existing = this.inFlightRefreshes.get(params.connectionId);
      if (existing) {
        const result = await awaitWithSignal(existing, params.signal);
        if (
          !params.force ||
          result.refreshed ||
          !needsSubscriptionRefresh(result.credential, {
            leadMs,
            keepAliveAfterMs: params.keepAliveAfterMs,
            force: false,
          })
        ) {
          return result;
        }
        continue;
      }
      const flight = runLockedSubscriptionRefresh({
        storage: this.deps.storage,
        refresher: this.deps.refresher,
        shutdownSignal: this.shutdownController.signal,
        userId: params.userId,
        connectionId: params.connectionId,
        leadMs,
        keepAliveAfterMs: params.keepAliveAfterMs,
        force: params.force === true,
      }).finally(() => {
        if (this.inFlightRefreshes.get(params.connectionId) === flight) {
          this.inFlightRefreshes.delete(params.connectionId);
        }
      });
      // Avoid unhandled rejections if the initiating caller aborts before
      // the shared single-flight refresh settles.
      void flight.catch(() => undefined);
      this.inFlightRefreshes.set(params.connectionId, flight);
      return awaitWithSignal(flight, params.signal);
    }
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
        const recovered = await capture(
          await this.deps.files.read(previousPath),
          previousPath,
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
      const commit = async (workId: string, path: string) => {
        if (failure) throw failure;
        if (superseded) return;
        let credential: string;
        try {
          credential = await capture(stored.credential, path);
        } catch (error) {
          if (error instanceof InvalidSubscriptionCredentialError) {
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
            return;
          }
          throw error;
        }
        rejectedCredential = undefined;
        if (credential === stored.credential) return;
        await this.deps.files.syncNativeCredential(path, fileName);
        await this.deps.files.persist(path, credential);
        const version = await this.deps.storage.updateSubscriptionAuthWork({
          ...owner,
          action: "commit",
          workId,
          expectedVersion: stored.credentialVersion,
          credential,
        });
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
      };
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
          return commit(workId, path);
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
      const flush = async () => {
        schedule();
        await queue;
        if (failure) throw failure;
        // No later read is certain here, so a caller must know of the loss.
        if (rejectedCredential instanceof IncompleteSubscriptionCredentialError)
          throw rejectedCredential;
      };
      return {
        path,
        connection: stored.connection,
        credential: stored.credential,
        signal: controller.signal,
        flush,
        confirmValidation: async () => {
          const confirmation = queue.then(async () => {
            await commit(workId, path);
            if (rejectedCredential) throw rejectedCredential;
            controller.signal.throwIfAborted();
            if (superseded) return;
            await this.deps.storage.updateSubscriptionAuthWork({
              ...owner,
              action: "validate",
              workId,
              expectedVersion: stored.credentialVersion,
            });
          });
          queue = confirmation.catch((error) => {
            if (error instanceof InvalidSubscriptionCredentialError) return;
            fail(error);
          });
          await confirmation;
        },
        requireReauthentication: async () => {
          await flush();
          if (superseded) return;
          await this.deps.storage.updateSubscriptionAuthWork({
            ...owner,
            action: "invalidate",
            workId,
            expectedVersion: stored.credentialVersion,
          });
        },
        close: async () => {
          if (closed) return;
          closed = true;
          watcher?.close();
          if (poll) clearInterval(poll);
          try {
            try {
              await flush();
            } finally {
              await this.deps.files.remove(path);
            }
          } finally {
            this.active.delete(controller);
          }
        },
      };
    } catch (error) {
      watcher?.close();
      if (poll) clearInterval(poll);
      this.active.delete(controller);
      throw error;
    }
  }
}

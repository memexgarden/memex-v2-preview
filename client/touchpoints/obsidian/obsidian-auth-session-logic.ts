import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { ObsidianAuthServiceInterface } from "@/features/obsidian/services/obsidian-auth-service";
import type { ObsidianAuthSessionStorageInterface } from "./storage/obsidian-auth-session-storage";

interface ObsidianAuthSessionPersistenceOptions {
  storage: ObsidianAuthSessionStorageInterface;
  authService: ObsidianAuthServiceInterface;
  onWarning?: (message: string, error?: unknown) => void;
}

export class ObsidianAuthSessionLogic {
  private readonly onWarning?: (message: string, error?: unknown) => void;
  private readonly authService: ObsidianAuthServiceInterface;
  private readonly storage: ObsidianAuthSessionStorageInterface;

  constructor(options: ObsidianAuthSessionPersistenceOptions) {
    this.onWarning = options.onWarning;
    this.storage = options.storage;
    this.authService = options.authService;
  }

  restoreSessionEffect(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const { session: storedSession, invalid } = this.storage.load();
      if (invalid) {
        this.clearStoredSession();
        return;
      }
      if (storedSession == null) {
        return;
      }

      yield* Effect.tryPromise({
        try: () => this.authService.restoreSession(storedSession),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            this.warn(
              "Failed to restore persisted Obsidian auth session",
              error,
            );
            this.clearStoredSession();
          }),
        ),
      );
    });
  }

  restoreSession(): Promise<void> {
    return runBoundaryEffect(this.restoreSessionEffect());
  }

  startSync(): () => void {
    return this.authService.onSessionChanged((session) => {
      this.persistSession(session);
    });
  }

  syncCurrentSessionEffect(): Effect.Effect<void> {
    return Effect.tryPromise({
      try: () => this.authService.getSession(),
      catch: (error) => error,
    }).pipe(
      Effect.tap((session) =>
        Effect.sync(() => {
          this.persistSession(session);
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          this.warn("Failed to sync current Obsidian auth session", error);
        }),
      ),
      Effect.asVoid,
    );
  }

  syncCurrentSession(): Promise<void> {
    return runBoundaryEffect(this.syncCurrentSessionEffect());
  }

  private persistSession(session: AuthSessionPayload | null): void {
    try {
      if (session == null) {
        this.clearStoredSession();
        return;
      }

      this.storage.save(session);
    } catch (error) {
      this.warn("Failed to persist Obsidian auth session", error);
    }
  }

  private clearStoredSession(): void {
    try {
      this.storage.clear();
    } catch (error) {
      this.warn("Failed to clear persisted Obsidian auth session", error);
    }
  }

  private warn(message: string, error?: unknown): void {
    this.onWarning?.(message, error);
  }
}

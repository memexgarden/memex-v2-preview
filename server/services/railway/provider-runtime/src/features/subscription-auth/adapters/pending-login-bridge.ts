import { Effect, Fiber } from "effect";
import type { EncryptedValue } from "../../core/utils/encryption";

/** The connection that the last claim of a login wrote, or tried to write. */
export interface LoginSave {
  connectionId?: string;
}

interface PendingLogin<Identity> {
  expiresAt: number;
  identity?: Identity;
  /** Empty after the account got its connection. */
  credential?: EncryptedValue;
  accessHash?: string;
  claiming?: Fiber.Fiber<void, unknown>;
  save?: LoginSave;
}

export interface ClaimDependencies<Identity> {
  getSubjects: (userId: string) => Effect.Effect<Set<string>, unknown>;
  decrypt: (credential: EncryptedValue) => string;
  connect: (
    userId: string,
    credential: string,
    save: LoginSave,
  ) => Effect.Effect<void, unknown>;
  saveContact: (
    userId: string,
    identity: Identity,
  ) => Effect.Effect<void, unknown>;
}

/** Each provider indexes only logins that completed the code exchange. */
export class PendingLoginBridge<Identity extends { subject: string }> {
  private readonly bySubject = new Map<string, Set<PendingLogin<Identity>>>();

  add(login: PendingLogin<Identity>): void {
    const subject = login.identity?.subject;
    if (!subject) throw new Error("Missing login subject");
    const pending =
      this.bySubject.get(subject) ?? new Set<PendingLogin<Identity>>();
    pending.add(login);
    this.bySubject.set(subject, pending);
  }

  remove(login: PendingLogin<Identity>): void {
    const subject = login.identity?.subject;
    if (!subject) return;
    const pending = this.bySubject.get(subject);
    pending?.delete(login);
    if (!pending?.size) this.bySubject.delete(subject);
  }

  claimForUser(
    userId: string,
    deps: ClaimDependencies<Identity>,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.bySubject.size) return;
      const subjects = yield* deps.getSubjects(userId);
      for (const subject of subjects) {
        for (const login of this.bySubject.get(subject) ?? []) {
          if (!login.claiming) {
            const { identity } = login;
            if (
              login.expiresAt <= Date.now() ||
              !login.accessHash ||
              identity?.subject !== subject
            )
              continue;
            // Detached, because other requests can wait for the same claim.
            login.claiming = yield* Effect.forkDetach(
              this.claim({ userId, login, identity, deps }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    login.claiming = undefined;
                  }),
                ),
              ),
            );
          }
          yield* Fiber.join(login.claiming);
        }
      }
    });
  }

  private claim({
    userId,
    login,
    identity,
    deps,
  }: {
    userId: string;
    login: PendingLogin<Identity>;
    identity: Identity;
    deps: ClaimDependencies<Identity>;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { credential } = login;
      if (credential) {
        const decrypted = yield* Effect.try({
          try: () => deps.decrypt(credential),
          catch: (error) => error,
        });
        login.save ??= {};
        yield* deps.connect(userId, decrypted, login.save);
        // A repeated claim must not store this credential over a newer one.
        login.credential = undefined;
      }
      yield* deps.saveContact(userId, identity);
      this.remove(login);
    });
  }
}

import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AgentCreateUserInput, AgentCreateUserOutput } from "../types";
import type {
  BackendLogicProps,
  UserInitializationWorkflow,
} from "../../core/handlers/types";
import type { UsersAccountLogic } from "../../users/types";

export const AGENT_CREATE_USER_RECOVERY_HINT =
  "To recover/get API key later, open memex.garden/auth and reset their password; then generate key in Settings.";

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function getString(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() : undefined;
}

type AgentCreateUserDeps = BackendLogicProps<never, "authAdmin"> & {
  users: Pick<
    UsersAccountLogic,
    "getUserEffect" | "getUserByEmail" | "updateUser"
  >;
  getServerTimestamp: () => number;
  /** Reads the MCP API key of the user, or makes one. */
  ensureMcpApiKey: (userId: string) => Effect.Effect<string, unknown>;
  initializeUser: (
    input: Omit<
      Parameters<UserInitializationWorkflow["initializeUser"]>[0],
      "storage" | "services"
    >,
  ) => Promise<unknown>;
};

function findAuthUserByEmail(
  authAdmin: AgentCreateUserDeps["services"]["authAdmin"],
  email: string,
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const targetEmail = normalizeEmail(email);
    let page = 1;

    while (true) {
      const {
        users,
        page: currentPage,
        totalPages,
        error,
      } = yield* Effect.tryPromise({
        try: () => authAdmin.listUsers({ page, perPage: 1000 }),
        catch: (cause) => cause,
      });

      if (error) {
        return yield* Effect.fail(
          new Error(
            `Failed to list users: ${error.message || JSON.stringify(error)}`,
          ),
        );
      }

      const found = users.find(
        (user) => normalizeEmail(user.email ?? "") === targetEmail,
      );
      if (found) {
        return found.id;
      }

      const nextPage = currentPage + 1;
      if (!totalPages || nextPage > totalPages) {
        return null;
      }
      page = nextPage;
    }
  });
}

export class AgentCreateUserLogic extends Logic<
  AgentCreateUserDeps,
  Record<string, never>
> {
  constructor(deps: AgentCreateUserDeps) {
    super({ deps, initialState: {} });
  }

  create(
    payload: AgentCreateUserInput,
  ): Effect.Effect<
    AgentCreateUserOutput | { existingUserEmail: string },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { users, services } = this.deps;

      const targetUserEmail = normalizeEmail(
        getString(payload?.targetUserEmail) ?? "",
      );
      if (!targetUserEmail) {
        return yield* Effect.fail(new Error("targetUserEmail is required"));
      }

      const existingAuthUserId = yield* findAuthUserByEmail(
        services.authAdmin,
        targetUserEmail,
      );
      const existingProfile = yield* Effect.tryPromise({
        try: () => users.getUserByEmail(targetUserEmail),
        catch: (error) => error,
      });

      if (existingAuthUserId || existingProfile) {
        return { existingUserEmail: targetUserEmail };
      }

      // An interruption between the account, its profile and its API key would
      // leave an account that a retry refuses.
      return yield* this.createAccount({
        email: targetUserEmail,
        name: getString(payload?.targetUserName),
        picture: getString(payload?.targetUserPicture),
      }).pipe(Effect.uninterruptible);
    });
  }

  private createAccount({
    email,
    name,
    picture,
  }: {
    email: string;
    name?: string;
    picture?: string;
  }): Effect.Effect<
    AgentCreateUserOutput | { existingUserEmail: string },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const { services, getServerTimestamp, initializeUser } = this.deps;
      const { user: createdAuthUser, error } = yield* Effect.tryPromise({
        try: () =>
          services.authAdmin.createUser({
            email,
            emailConfirm: true,
            userMetadata: {
              full_name: name,
              avatar_url: picture,
            },
          }),
        catch: (cause) => cause,
      });

      if (error) {
        const isDuplicate = /already|duplicate|exists/i.test(
          String(error.message || error),
        );
        if (!isDuplicate) {
          return yield* Effect.fail(
            new Error(`Failed to create auth user: ${error.message || error}`),
          );
        }

        return { existingUserEmail: email };
      }

      if (!createdAuthUser) {
        return yield* Effect.fail(
          new Error("Auth user creation returned no user"),
        );
      }

      yield* Effect.tryPromise({
        try: () =>
          initializeUser({
            email,
            userId: createdAuthUser.id,
            now: getServerTimestamp(),
            name,
            picture,
          }),
        catch: (cause) => cause,
      });

      const apiKey = yield* this.deps.ensureMcpApiKey(createdAuthUser.id);

      return {
        userId: createdAuthUser.id,
        userEmail: email,
        isNewUser: true,
        apiKey,
        recoveryHint: AGENT_CREATE_USER_RECOVERY_HINT,
      };
    });
  }
}

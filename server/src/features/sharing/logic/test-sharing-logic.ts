import { createHash } from "node:crypto";
import { Effect } from "effect";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { SharingStorageInterface } from "../storage/types";
import { SharingLogic } from "./sharing-logic";

type Answers = Record<string, unknown>;

const EFFECT_METHODS = new Set<string>([
  "createSharedResourceInvite",
  "recordSharedResourceVisit",
  "getSharedResourceGrant",
  "promoteActiveSharedResourceGrant",
  "createSharedResourceGrantIfMissing",
  "getActiveSharedResourceInviteById",
  "getPublicSharedLibraryEntryResourceByLibraryEntryId",
  "revokeOwnedSharedResourceGrant",
  "getSharedResourceById",
  "getSharedResourceByPublicTokenHash",
  "getActiveGrant",
  "listGrantedLibraryEntryResourcesForContent",
  "listGrantedLibraryEntryResourcesForExternalId",
  "listOwnedLibraryEntryResourcesForContent",
  "listOwnedLibraryEntryResourcesForExternalId",
  "listOwnedViewResources",
  "listGrantedViewResources",
  "getContentEntityExternalId",
  "listOwnedPublicSharedResources",
  "getShareableContentEntityById",
  "getUserLibraryEntryIdForContentId",
  "getPublicAnnotationById",
  "getOwnedPublicSharedLibraryEntryResourceByContentId",
  "getContentEntityReferenceContentIds",
  "listPrivateAnnotationIds",
  "getOwnerTagEntitiesByIds",
  "listSharedResourcesByIds",
  "listActiveWriterGrantsForResource",
  "listActiveGrantsForResources",
  "listActiveGrantsForResource",
  "listSharedResourceVisitsForUser",
] satisfies (keyof SharingStorageInterface)[]);

/**
 * SharingLogic over fakes that record each call as `<name> <arguments>`. An
 * answer is a value, or a function that receives the arguments of the call.
 */
export function createSharingLogic(options: {
  userId?: string | null;
  sharing?: Answers;
  user?: Answers;
  pageInteractions?: Answers;
  search?: unknown;
  save?: unknown;
  sendInvite?: () => void;
}): { logic: SharingLogic; calls: string[] } {
  const calls: string[] = [];
  const answer =
    (name: string, value: unknown) =>
    async (...args: unknown[]): Promise<unknown> => {
      const inputs = args.filter((arg) => !(arg instanceof AbortSignal));
      calls.push(`${name} ${JSON.stringify(inputs).slice(1, -1)}`);
      return typeof value === "function" ? value(...args) : value;
    };
  const fake = (name: string, answers: Answers = {}) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => {
          const run = answer(`${name}.${method}`, answers[method] ?? null);
          const isEffect =
            name === "user" ||
            (name === "sharing" && EFFECT_METHODS.has(method));
          return isEffect
            ? (...args: unknown[]) =>
                Effect.tryPromise({ try: () => run(...args), catch: (e) => e })
            : run;
        },
      },
    );
  const userId = options.userId === undefined ? "owner" : options.userId;
  const deps = {
    userId,
    db: "database",
    storage: {
      sharing: fake("sharing", options.sharing),
      user: fake("user", options.user),
      pageInteractions: fake("pages", options.pageInteractions),
    },
    services: {
      crypto: {
        randomBytes: (length: number) => new Uint8Array(length),
        digest: async (_algorithm: string, data: Uint8Array) =>
          new Uint8Array(createHash("sha256").update(data).digest()).buffer,
      },
      sharingInvites: {
        sendInviteSignInOtp: answer("invites.send", options.sendInvite),
      },
    },
    searchWorkflow: {
      searchContentApi: async (
        input: unknown,
        searchDeps: { userId: string },
      ) => {
        calls.push(`search as ${searchDeps.userId} ${JSON.stringify(input)}`);
        return options.search;
      },
    },
    sharingRuntimeWorkflow: {
      getInviteRedirectBaseUrl: () => "https://memex.test",
      saveContentEntity: async (
        input: unknown,
        saveDeps: { userId: string },
      ) => {
        calls.push(`save as ${saveDeps.userId} ${JSON.stringify(input)}`);
        return options.save;
      },
    },
  } as unknown as FunctionHandlerDeps;
  return { logic: new SharingLogic(deps), calls };
}

export async function runSharing<T>(
  options: Parameters<typeof createSharingLogic>[0],
  operation: (logic: SharingLogic) => Promise<T> | Effect.Effect<T, unknown>,
): Promise<{ calls: string[]; result: T | string }> {
  const { logic, calls } = createSharingLogic(options);
  const work = operation(logic);
  const result = await (
    Effect.isEffect(work) ? runBoundaryEffect(work) : work
  ).catch((error: Error) => String(error));
  return { calls, result };
}

export const sharedResource = {
  id: "resource-1",
  owner_user_id: "owner",
  resource_type: "library_entry",
  resource_id: "content-1",
  view_id: null,
  external_id: "external-1",
  access_mode: "public_link",
  title: "Title",
  description: null,
  public_token: "token",
  public_token_hash: createHash("sha256").update("token").digest("hex"),
  metadata: {},
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};

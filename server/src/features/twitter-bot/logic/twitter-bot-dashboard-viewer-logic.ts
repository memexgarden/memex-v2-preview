import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TwitterProfileContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { call, callWrite } from "../utils/bot-effects";
import { isTwitterBotPlaceholderEmail } from "../utils/placeholder-email";

import type {
  TwitterBotBackendDeps,
  TwitterBotDashboardViewerResolution,
} from "../types";

type DashboardViewerDeps = {
  storage: Pick<
    TwitterBotBackendDeps["storage"],
    "pageInteractions" | "twitterBot" | "user"
  >;
  getTwitterProfileData(params: {
    twitterHandle: string;
    userId: string | null;
  }): Promise<TwitterProfileContentEntity>;
};

function loadTwitterProfileEntityByHandle(
  deps: DashboardViewerDeps,
  twitterHandle: string,
): Effect.Effect<TwitterProfileContentEntity | null, unknown> {
  const normalizedHandle = normalizeTwitterHandle(twitterHandle);
  if (!normalizedHandle) {
    return Effect.succeed(null);
  }

  return deps.storage.twitterBot
    .findTwitterProfileContentEntity(normalizedHandle)
    .pipe(
      Effect.map((data) => {
        if (!data) {
          return null;
        }

        const metadata = (data.metadata ??
          {}) as Partial<TwitterProfileContentEntity>;

        return {
          ...metadata,
          id: data.id,
          external_id: data.external_id ?? undefined,
          created_at: Date.parse(data.created_at),
          updated_at: Date.parse(data.updated_at),
          type: "twitterProfile" as const,
          author_name: metadata.author_name ?? "",
          author_handle: metadata.author_handle ?? normalizedHandle,
          author_id: metadata.author_id ?? "",
          description: metadata.description ?? "",
          media: metadata.media ?? [],
        };
      }),
    );
}

function ensureTwitterProfileEntity(params: {
  deps: DashboardViewerDeps;
  profileOwnerId: string;
  callerUserId: string | null;
  twitterHandle: string;
}): Effect.Effect<TwitterProfileContentEntity | null, unknown> {
  return Effect.gen(function* () {
    const existingEntity = yield* loadTwitterProfileEntityByHandle(
      params.deps,
      params.twitterHandle,
    );
    if (existingEntity) {
      return existingEntity;
    }

    const twitterProfile = yield* call(() =>
      params.deps.getTwitterProfileData({
        twitterHandle: params.twitterHandle,
        userId: params.callerUserId,
      }),
    );
    const saveResult = yield* callWrite(() =>
      params.deps.storage.pageInteractions.saveContentEntity({
        data: twitterProfile,
        userId: params.profileOwnerId,
      }),
    );

    return {
      ...twitterProfile,
      id: saveResult.contentEntityId,
    };
  });
}

/**
 * Resolves whether a `?tid=` dashboard preview may execute and, if so, which
 * placeholder user it should execute as.
 *
 * A matching profile allows preview if `is_twitter_bot_placeholder` is true or
 * its email uses the bot placeholder domain. Other matching profiles are claimed.
 */
function resolveTwitterBotDashboardViewer(
  deps: DashboardViewerDeps,
  params: { tid: string | null | undefined; userId: string | null },
): Effect.Effect<TwitterBotDashboardViewerResolution, unknown> {
  return Effect.gen(function* () {
    const normalizedHandle = normalizeTwitterHandle(params.tid);
    if (!normalizedHandle) {
      return {
        status: "not-found",
        twitterHandle: null,
        isReadOnly: true,
      };
    }

    const matchingUser =
      (yield* call(() =>
        deps.storage.user.getUsersByTwitterHandle(normalizedHandle),
      )).find(
        (user) =>
          normalizeTwitterHandle(user.twitterHandle) === normalizedHandle,
      ) ?? null;

    if (!matchingUser) {
      return {
        status: "not-found",
        twitterHandle: normalizedHandle,
        isReadOnly: true,
      };
    }

    const resolvedHandle =
      normalizeTwitterHandle(matchingUser.twitterHandle) ?? normalizedHandle;
    const twitterProfile = yield* ensureTwitterProfileEntity({
      deps,
      profileOwnerId: matchingUser.id,
      callerUserId: params.userId,
      twitterHandle: resolvedHandle,
    });

    const isLegacyPlaceholder =
      matchingUser.isTwitterBotPlaceholder === true ||
      isTwitterBotPlaceholderEmail(matchingUser.email);

    if (!isLegacyPlaceholder) {
      return {
        status: "claimed",
        twitterHandle: resolvedHandle,
        isReadOnly: true,
        ...(twitterProfile ? { twitterProfile } : {}),
      };
    }

    return {
      status: "active",
      twitterHandle: resolvedHandle,
      userId: matchingUser.id,
      isReadOnly: true,
      ...(twitterProfile ? { twitterProfile } : {}),
    };
  });
}

export class TwitterBotDashboardViewerLogic extends Logic<
  DashboardViewerDeps,
  Record<string, never>
> {
  constructor(deps: DashboardViewerDeps) {
    super({ deps, initialState: {} });
  }

  execute(params: { tid: string | null | undefined; userId: string | null }) {
    return resolveTwitterBotDashboardViewer(this.deps, params);
  }
}

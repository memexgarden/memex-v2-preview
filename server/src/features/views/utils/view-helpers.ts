import type {
  ExecuteViewSearchOutput,
  ShareViewInput,
  ViewAccessSummary,
  ViewExpression,
} from "@app/common/features/views/types";
import { collectViewExpressionAiFilterIds } from "@app/common/features/views/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { ViewsStorageInterface } from "../storage/types";

export const isPublicLinkAccessMode = (
  accessMode: ShareViewInput["accessMode"],
): boolean =>
  accessMode === "public_link" || accessMode === "public_link_contribute";

export function buildViewAccessSummary(params: {
  ownerUserId: string;
  grants: Awaited<
    ReturnType<
      FunctionHandlerDeps["storage"]["sharing"]["listActiveGrantsForResources"]
    >
  >;
}): ViewAccessSummary {
  const writeUserIds = new Set<string>();
  const readUserIds = new Set<string>();

  for (const grant of params.grants) {
    if (grant.role === "writer") {
      writeUserIds.add(grant.grantee_user_id);
      readUserIds.delete(grant.grantee_user_id);
    } else if (!writeUserIds.has(grant.grantee_user_id)) {
      readUserIds.add(grant.grantee_user_id);
    }
  }

  return {
    ownerUserId: params.ownerUserId,
    writeUserIds: [...writeUserIds],
    readUserIds: [...readUserIds],
  };
}

export const normalizeStringArray = (
  values?: string[],
): string[] | undefined => {
  const normalized = [
    ...new Set((values ?? []).map((value) => value.trim())),
  ].filter((value) => value.length > 0);
  return normalized.length > 0 ? normalized : undefined;
};

export const normalizeFavicon = (favicon?: string): string =>
  favicon?.trim().slice(0, 64) ?? "";

export const EMPTY_VIEW_SEARCH_RESULT: ExecuteViewSearchOutput = {
  results: [],
  extraEntities: [],
  referencesByResultId: {},
  referencedEntities: [],
  referencedTags: [],
  chunkContextsByResultId: {},
  chunkMatchContextsByResultId: {},
  meta: {
    offset: 0,
    limit: 0,
    returnedCount: 0,
    rerankApplied: false,
    usageMicrosCharged: 0,
    remainingUsageBalance: {
      usageBalancePaygMicros: 0,
      usageBalanceSubscriptionMicros: 0,
      total: 0,
    },
  },
};

export function assertCompiledViewExpression(expression: ViewExpression): void {
  if (collectViewExpressionAiFilterIds(expression).length > 0) {
    throw new Error("View AI filters must be compiled before view execution");
  }
}

export function requireUserId(userId: string | null): string {
  if (!userId) {
    throw new Error("User not authenticated");
  }
  return userId;
}

export function requireViewsStorage(
  views: ViewsStorageInterface | undefined,
): ViewsStorageInterface {
  if (!views) {
    throw new Error("Views storage is not configured");
  }
  return views;
}

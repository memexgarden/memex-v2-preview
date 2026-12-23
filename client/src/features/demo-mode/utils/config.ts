import {
  ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
  ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  DEMO_MODE_QUERY_PARAM,
  LANDING_DEMO_CONVERSION_QUERY_PARAM,
  LANDING_DEMO_CONVERSION_QUERY_VALUE,
  LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM,
  normalizeDemoSlug,
  resolveLandingDemoOwnerUserIdForApiUrl,
  type DemoModeConfig,
  type DemoSurface,
} from "@app/common/features/demo-mode/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { getApiUrl } from "@/features/core/utils/api-url";
import {
  getDemoSessionStorage,
  readDemoShadowItem,
  removeDemoShadowItem,
  writeDemoShadowItem,
} from "../storage/demo-shadow-storage";
import { HERO_PREVIEW_SLUG } from "../types";

const DEMO_SHADOW_SESSION_STORAGE_PREFIX = "memex-demo-mode-shadow-session";
const LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY =
  "memex-landing-demo-conversion-user-id";

function getLandingDemoConversionSearchParams(): URLSearchParams {
  return new URLSearchParams({
    [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]: ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
    [LANDING_DEMO_CONVERSION_QUERY_PARAM]: LANDING_DEMO_CONVERSION_QUERY_VALUE,
  });
}

export function buildLandingDemoQuestionnairePath(): string {
  return `/get-started?${getLandingDemoConversionSearchParams().toString()}`;
}

function buildLandingDemoSignupPath(userId: string): string {
  const params = getLandingDemoConversionSearchParams();
  params.set(LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM, userId);
  params.set("next", buildLandingDemoQuestionnairePath());
  return `/auth?${params.toString()}`;
}

export function getLandingDemoConversionExpectedUserId(
  search: string,
): string | null {
  return (
    new URLSearchParams(search)
      .get(LANDING_DEMO_CONVERSION_USER_ID_QUERY_PARAM)
      ?.trim() || getLandingDemoConversionUserId()
  );
}

function setSessionStorageValue(key: string, value: string | null): void {
  try {
    if (value == null) {
      removeDemoShadowItem(getDemoSessionStorage(), key);
    } else {
      writeDemoShadowItem(getDemoSessionStorage(), key, value);
    }
  } catch {
    // Session storage can be unavailable in privacy-restricted browsers.
  }
}

function getSessionStorageValue(key: string): string | null {
  try {
    return readDemoShadowItem(getDemoSessionStorage(), key)?.trim() || null;
  } catch {
    return null;
  }
}

export function setLandingDemoConversionUserId(userId: string | null): void {
  setSessionStorageValue(LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY, userId);
}

/** Keeps the anonymous demo user for the conversion and opens the sign-up. */
export function startLandingDemoSignup(userId: string): void {
  setLandingDemoConversionUserId(userId);
  window.location.assign(buildLandingDemoSignupPath(userId));
}

function getLandingDemoConversionUserId(): string | null {
  return getSessionStorageValue(LANDING_DEMO_CONVERSION_USER_ID_SESSION_KEY);
}

function getDemoShadowSessionStorageKey(params: {
  slug: string;
  surface?: DemoSurface;
}): string {
  return [
    DEMO_SHADOW_SESSION_STORAGE_PREFIX,
    params.surface ?? "default",
    params.slug,
  ].join(":");
}

function getOrCreateDemoShadowSessionId(params: {
  slug: string;
  surface?: DemoSurface;
}): string {
  try {
    const storage = getDemoSessionStorage();
    const key = getDemoShadowSessionStorageKey(params);
    const existing = readDemoShadowItem(storage, key)?.trim();
    if (existing) {
      return existing;
    }

    const next = generateUUID();
    writeDemoShadowItem(storage, key, next);
    return next;
  } catch {
    return generateUUID();
  }
}

export function getDemoModeFromSearch(
  search: string,
  surface?: DemoSurface,
): DemoModeConfig | null {
  const params = new URLSearchParams(search);
  const slug = normalizeDemoSlug(params.get(DEMO_MODE_QUERY_PARAM));
  if (!slug) {
    return null;
  }

  return {
    enabled: true,
    slug,
    // The live preview has no shadow store. Keep its route setup key stable.
    shadowSessionId:
      slug === HERO_PREVIEW_SLUG
        ? HERO_PREVIEW_SLUG
        : getOrCreateDemoShadowSessionId({ slug, surface }),
    ownerUserId:
      resolveLandingDemoOwnerUserIdForApiUrl({
        slug,
        apiUrl: getApiUrl(),
      }) ?? undefined,
    surface,
  };
}

export {
  isAnonymousLandingDemoSearch,
  isLandingDemoPricingHandoffSearch,
  isLandingDemoSignupConversionSearch,
} from "@app/common/features/core/utils/demo-mode/landing-demo-routing";

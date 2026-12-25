import { Effect } from "effect";
import { getCanonicalLinkedInCompanyUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { attemptSync } from "../../core/utils/attempt";
import type {
  DirectLinkedInServiceInterface,
  LinkedInCompanyAcquisition,
  LinkedInPostAcquisition,
  LinkedInServiceInterface,
} from "../../linkedIn/types";
import {
  SocialContentProviderError,
  type SocialContentProviderConfig,
} from "./provider-config";
import { asRecord, asNumber, firstValue, firstString } from "./payload-helpers";
import type {
  AcquireSocialContentEffect,
  ProviderResponseTape,
} from "../types";

function toLinkedInPostAcquisition(
  payload: unknown,
  sourceUrl: string,
): LinkedInPostAcquisition {
  const entity =
    asRecord(firstValue(payload, ["entity", "post", "linkedin"])) ??
    asRecord(payload);
  const externalId = firstString(entity, [
    "external_id",
    "externalId",
    "activity_urn",
    "urn",
    "id",
    "url",
  ]);
  const text = firstString(entity, [
    "text",
    "commentary.text",
    "description",
    "content",
  ]);
  if (!entity || !externalId || !text) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message: "Social API response is missing LinkedIn post identity or text",
    });
  }

  const profileRecord =
    asRecord(firstValue(payload, ["profile", "author"])) ??
    asRecord(entity.author);
  const profileName = firstString(profileRecord, [
    "author_name",
    "name",
    "display_name",
  ]);
  const profileUrl = firstString(profileRecord, [
    "external_id",
    "url",
    "author_url",
    "id",
  ]);

  return {
    entity: {
      ...entity,
      type: "linkedin",
      external_id: externalId,
      text,
      url: firstString(entity, ["url", "post_url"]) ?? sourceUrl,
    },
    ...(profileRecord && profileName && profileUrl
      ? {
          profile: {
            ...profileRecord,
            type: "linkedinProfile" as const,
            external_id: profileUrl,
            title: profileName,
            author_name: profileName,
          },
        }
      : {}),
    ...(firstString(payload, ["quotedPostUrl", "quoted_post_url", "quote.url"])
      ? {
          quotedPostUrl: firstString(payload, [
            "quotedPostUrl",
            "quoted_post_url",
            "quote.url",
          ]),
        }
      : {}),
  };
}

function toLinkedInCompanyAcquisition(
  payload: unknown,
  sourceUrl: string,
): LinkedInCompanyAcquisition {
  const company =
    asRecord(firstValue(payload, ["company", "organization", "linkedin"])) ??
    asRecord(payload);
  const name = firstString(company, ["name", "title"]);
  const rawCanonicalUrl =
    firstString(company, [
      "canonical_url",
      "canonicalUrl",
      "url",
      "company_url",
    ]) ?? sourceUrl;
  const canonicalUrl =
    getCanonicalLinkedInCompanyUrl(rawCanonicalUrl) ??
    getCanonicalLinkedInCompanyUrl(sourceUrl);
  if (!company || !name || !canonicalUrl) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message:
        "Social API response is missing LinkedIn company identity or name",
    });
  }

  const logoUrl = firstString(company, [
    "logo_url",
    "logoUrl",
    "logo.contentUrl",
    "logo.url",
  ]);
  const bannerUrl = firstString(company, [
    "banner_url",
    "bannerUrl",
    "cover_image_url",
    "coverImage.url",
  ]);
  const employeeCount = asNumber(
    firstValue(company, [
      "employee_count",
      "employeeCount",
      "numberOfEmployees.value",
      "staff_count",
    ]),
  );
  const founded = asNumber(
    firstValue(company, ["founded", "founded_year", "foundedYear"]),
  );

  return {
    ...company,
    type: "linkedinCompany",
    external_id: canonicalUrl,
    title: name,
    name,
    url: canonicalUrl,
    canonical_url: canonicalUrl,
    about: firstString(company, ["about", "description"]),
    description: firstString(company, ["description", "about"]),
    slogan: firstString(company, ["slogan", "tagline"]),
    ...(employeeCount != null ? { employee_count: employeeCount } : {}),
    website: firstString(company, ["website", "website_url", "sameAs"]),
    industry: firstString(company, ["industry", "industry_name"]),
    company_size: firstString(company, [
      "company_size",
      "companySize",
      "employee_count_range",
    ]),
    headquarters: firstString(company, [
      "headquarters",
      "headquarter",
      "address.addressLocality",
      "location",
    ]),
    company_type: firstString(company, [
      "company_type",
      "organization_type",
      "organizationType",
      "type_name",
    ]),
    ...(founded != null ? { founded } : {}),
    ...(logoUrl ? { logo_url: logoUrl } : {}),
    ...(bannerUrl ? { banner_url: bannerUrl } : {}),
    ...(logoUrl || bannerUrl
      ? {
          media: [
            ...(logoUrl
              ? [{ type: "avatar" as const, original_url: logoUrl }]
              : []),
            ...(bannerUrl
              ? [
                  {
                    type: "banner" as const,
                    original_url: bannerUrl,
                  },
                ]
              : []),
          ],
        }
      : {}),
  };
}

export function wrapLinkedInService(params: {
  config: SocialContentProviderConfig;
  acquire: AcquireSocialContentEffect;
  currentProviderMode: ProviderResponseTape["currentProviderMode"];
  direct: DirectLinkedInServiceInterface;
}): LinkedInServiceInterface {
  return {
    fetchPublicPost: (url) =>
      params
        .acquire("linkedin-post", { url })
        .pipe(
          Effect.flatMap((payload) =>
            attemptSync(() => toLinkedInPostAcquisition(payload, url)),
          ),
        ),
    fetchPublicCompany: (url) =>
      params
        .acquire("linkedin-company", { url })
        .pipe(
          Effect.flatMap((payload) =>
            attemptSync(() => toLinkedInCompanyAcquisition(payload, url)),
          ),
        ),
    fetchPublicPostHtmlEffect: (url) =>
      Effect.gen(function* () {
        if (params.currentProviderMode(params.config.mode) !== "memex") {
          return yield* params.direct.fetchPublicPostHtmlEffect(url);
        }
        const result = asRecord(
          yield* params.acquire("linkedin-profile", { url }),
        );
        if (typeof result?.html !== "string" || !result.html.trim()) {
          return yield* Effect.fail(
            new SocialContentProviderError({
              code: "invalid_response",
              message: "LinkedIn profile acquisition returned no HTML",
            }),
          );
        }
        return result.html;
      }),
  };
}

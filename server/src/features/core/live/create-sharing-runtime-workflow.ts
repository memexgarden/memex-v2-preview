import { createInviteRedirectBaseUrlReader } from "../utils/invite-redirect-base-url";
import { saveContentEntity } from "~/features/page-interactions/logic/save-content-entity-logic";
import {
  normalizeInviteEmails,
  PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
} from "~/features/sharing/utils/sharing-utils";
import { SharingLogic } from "~/features/sharing/logic/sharing-logic";
import type { SharingRuntimeWorkflow } from "../handlers/types";

export function createSharingRuntimeWorkflow({
  searchContentApi,
}: Pick<SharingRuntimeWorkflow, "searchContentApi">): SharingRuntimeWorkflow {
  return {
    getInviteRedirectBaseUrl: createInviteRedirectBaseUrlReader(),
    normalizeInviteEmails,
    publicSharedResourceContributeGrantRole:
      PUBLIC_SHARED_RESOURCE_CONTRIBUTE_GRANT_ROLE,
    sendSharedResourceInvites: ({ deps, ...params }) =>
      new SharingLogic(deps).sendSharedResourceInvites(params),
    saveContentEntity,
    searchContentApi,
  };
}

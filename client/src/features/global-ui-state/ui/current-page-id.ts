import type { ContentType } from "@app/common/features/page-interactions/types";
import { getContentIdForUrl } from "@app/common/features/page-interactions/utils";
import type { ExternalCurrentPage } from "../types";
import type { ExtUIDependencies } from "./global-ui-logic-types";
import type { PublicWebScope } from "@app/common/features/page-interactions/public-web-detection";
import { generateUUID } from "@app/common/utils/generate-uuid";
import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
  mapPublicWebContentIdDeterministic,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/page-interactions/id-policy";
export async function generateDeterministicCurrentPageIds(
  userId: string | undefined,
  params: {
    contentType: ContentType;
    externalId: string;
    publicWebScope?: PublicWebScope;
  },
): Promise<{
  contentId: string;
}> {
  const { contentType, externalId, publicWebScope } = params;

  let contentId = generateUUID();
  if (contentType === "web" && publicWebScope === "shared-public-web") {
    contentId = await mapPublicWebContentIdDeterministic({
      externalId,
    });
  } else if (isSharedContentType(contentType)) {
    contentId = await mapSharedContentIdDeterministic({
      type: contentType,
      externalId,
    });
  } else if (isDeterministicUserOwnedContentType(contentType)) {
    if (!userId) {
      throw new Error("User ID is required");
    }

    contentId = await mapUserOwnedContentIdDeterministic({
      userId,
      type: contentType,
      externalId,
    });
  }

  return {
    contentId,
  };
}

/** A new id for content that the global UI creates on the current page. */
export async function generateGlobalUIContentId({
  contentType,
  deps,
  externalCurrentPage,
}: {
  contentType: ContentType;
  deps: Pick<ExtUIDependencies, "bgModules" | "services"> & {
    pageHelperMode?: boolean;
  };
  externalCurrentPage: ExternalCurrentPage | null;
}): Promise<string> {
  if (contentType === "annotation" || contentType === "image") {
    // The mobile page helper's sidebar view creates notes and images
    // only with ids it handed out, so the helper asks it for them.
    if (deps.pageHelperMode === true) {
      return deps.bgModules.pageInteractions.generateContentId();
    }
    return generateUUID();
  }
  return getContentIdForUrl(
    externalCurrentPage?.url ?? deps.services.globalUIBrowser.getCurrentUrl(),
  );
}

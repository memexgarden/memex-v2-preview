import { createClient } from "@supabase/supabase-js";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { SavedPageContext } from "~/features/welcome/logic/types";
import { SavedPageStorage } from "~/features/welcome/storage/saved-page-storage";

export function createSavedPageStorage(context: SavedPageContext) {
  const client = createClient<CommonDatabase>(
    context.apiUrl,
    context.publishableKey,
    {
      accessToken: async () => context.authSession.accessToken,
      global: {
        fetch: withMemexApiRequests(fetch, [context.apiUrl]),
      },
    },
  );
  return {
    processingRequests: new SavedPageStorage({
      client,
      userId: context.userId,
    }),
    pageInteractions: new PageInteractionsStorage({ storage: client }),
  };
}

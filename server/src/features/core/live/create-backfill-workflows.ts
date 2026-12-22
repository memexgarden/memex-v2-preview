import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { V1SubscriberGrantLogic } from "~/features/entitlements/logic/v1-subscriber-grant-logic";
import { EntitlementsStorage } from "~/features/entitlements/storage/entitlements-storage";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { TwitterMediaBackfillLogic } from "~/features/twitter/logic/twitter-media-backfill-logic";
import type { FunctionHandlerDeps } from "../handlers/types";

export async function createV1SubscriberBackfillWorkflow(options: {
  db: BackendDatabaseClient;
  stripeSecretKey: string;
}) {
  const logger = new ConsoleLoggerService({ minLevel: "info" });
  const { createStripeService } = await import("./backend-services.js");
  const stripe = await createStripeService({
    secretKey: options.stripeSecretKey,
    logger,
  });
  const grant = new V1SubscriberGrantLogic({
    storage: {
      entitlements: new EntitlementsStorage({ db: options.db, logger }),
    },
    services: { stripe },
  });
  return {
    listCustomerEmails: () => stripe.listCustomerEmails(),
    grantV1Subscriber: grant.grantIfEligible.bind(grant),
  };
}

export function createTwitterMediaBackfillWorkflow(
  deps: Pick<
    FunctionHandlerDeps,
    | "db"
    | "storage"
    | "services"
    | "contentBillingWorkflow"
    | "mediaEnrichmentWorkflow"
    | "mediaTranscriptionTimingLogs"
    | "imageAnalysisWorkflow"
  >,
) {
  const backfill = new TwitterMediaBackfillLogic({
    storage: { twitter: deps.storage.twitter },
    services: { twitter: deps.services.twitter },
    analyzeImage: (path) =>
      deps.imageAnalysisWorkflow.analyzeTransformedStorageImage({
        path,
      }),
    transcribeMediaUrlCandidates: (params) =>
      deps.mediaEnrichmentWorkflow.transcribeMediaUrlCandidatesWithBilling({
        ...params,
        deps,
        transcriptionWorkflow: deps.mediaEnrichmentWorkflow,
      }),
  });
  return backfill.materialize.bind(backfill);
}

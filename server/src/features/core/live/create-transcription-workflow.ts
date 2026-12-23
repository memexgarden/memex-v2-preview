import { TranscriptionLogic } from "~/features/transcription/logic/transcription-logic";
import { TranscriptionsLogic } from "~/features/transcriptions/logic/transcriptions-logic";
import type { TranscriptionsWorkflow } from "~/features/transcriptions/types";
import type { ContentBillingLogic } from "~/features/entitlements/logic/content-billing-logic";
import type { BackendLogicProps } from "../handlers/types";

export function createTranscriptionWorkflow({
  storage,
  contentBilling,
  selfHosted,
}: Pick<BackendLogicProps<"elevenLabsCredentials">, "storage"> & {
  contentBilling: Pick<
    ContentBillingLogic,
    "assertCanStartSaveStep" | "chargeUsageBalance"
  >;
  selfHosted: boolean;
}): TranscriptionLogic {
  return new TranscriptionLogic({
    credentials: storage.elevenLabsCredentials,
    assertCanStartSaveStep:
      contentBilling.assertCanStartSaveStep.bind(contentBilling),
    chargeUsageBalance: contentBilling.chargeUsageBalance.bind(contentBilling),
    selfHosted,
  });
}

export function createTranscriptionsWorkflow({
  storage,
  services,
  getServerTimestamp,
  contentBilling,
}: Omit<
  ConstructorParameters<typeof TranscriptionsLogic>[0],
  "contentBillingWorkflow"
> & {
  contentBilling: Pick<ContentBillingLogic, "chargeUsageBalance">;
}): TranscriptionsWorkflow {
  return new TranscriptionsLogic({
    storage,
    services,
    getServerTimestamp,
    contentBillingWorkflow: {
      chargeUsageBalance:
        contentBilling.chargeUsageBalance.bind(contentBilling),
    },
  });
}

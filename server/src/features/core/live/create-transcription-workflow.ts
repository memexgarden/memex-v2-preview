import { TranscriptionLogic } from "~/features/transcription/logic/transcription-logic";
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

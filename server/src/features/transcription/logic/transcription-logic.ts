import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";
import { isDurationPricedVideo } from "@app/common/features/core/utils/billing/content-save-prices";
import { VIDEO_SAVE_MINIMUM_MICROS } from "@app/common/features/usage-pricing/types";
import type { McpRuntimeWorkflow } from "../../core/handlers/mcp-runtime-workflow-types";
import { attempt } from "../../core/utils/attempt";
import type { ElevenLabsCredentialStorageInterface } from "../storage/types";
import type {
  ManageElevenLabsKeyInput,
  ManageElevenLabsKeyOutput,
  PrepareTranscriptionChargeInput,
  TranscriptionCharge,
  TranscriptionWorkflow,
} from "../types";

const NO_CHARGE: TranscriptionCharge = {
  complete: () => Effect.void,
};

function normalizeDurationSeconds(
  durationSeconds: number | null | undefined,
): number {
  return typeof durationSeconds === "number" &&
    Number.isFinite(durationSeconds) &&
    durationSeconds > 0
    ? durationSeconds
    : 0;
}

// Checks up front that the user can pay for a transcription and returns the
// handle that charges for it afterwards. Nothing is charged when no user is
// billed or when premium transcription uses the user's own ElevenLabs key.
type ChargeUsageBalance = McpRuntimeWorkflow["chargeUsageBalance"];

interface TranscriptionLogicProps {
  credentials: ElevenLabsCredentialStorageInterface;
  assertCanStartSaveStep: (
    userId: string,
    usageMicros: number,
  ) => Promise<void>;
  chargeUsageBalance: (
    input: Omit<Parameters<ChargeUsageBalance>[0], "storage">,
  ) => ReturnType<ChargeUsageBalance>;
  selfHosted: boolean;
}

export class TranscriptionLogic
  extends Logic<TranscriptionLogicProps, Record<string, never>>
  implements TranscriptionWorkflow
{
  constructor(deps: TranscriptionLogicProps) {
    super({ deps, initialState: {} });
  }

  async manageElevenLabsKey(
    userId: string,
    input: ManageElevenLabsKeyInput,
  ): Promise<ManageElevenLabsKeyOutput> {
    const storage = this.deps.credentials;
    if (input.action === "get")
      return { credential: await storage.getCredentialStatus(userId) };
    if (input.action === "remove") {
      await storage.removeApiKey(userId);
      return { credential: await storage.getCredentialStatus(userId) };
    }
    if (input.action !== "save")
      throw new Error("Unsupported ElevenLabs credential action");
    const apiKey = input.apiKey.trim();
    if (!apiKey) throw new Error("An ElevenLabs API key is required");
    return { credential: await storage.saveApiKey({ userId, apiKey }) };
  }
  prepareTranscriptionCharge(
    params: PrepareTranscriptionChargeInput,
  ): Effect.Effect<TranscriptionCharge, unknown> {
    const { credentials, selfHosted, ...billing } = this.deps;
    return Effect.gen(function* () {
      const { userId } = params;
      if (!userId) {
        return NO_CHARGE;
      }

      if (params.transcriptionQuality === "premium") {
        const credential = yield* attempt(() =>
          credentials.getApiKeyForDispatch(userId),
        );
        if (credential.apiKey) {
          return {
            ...NO_CHARGE,
            elevenLabsApiKey: credential.apiKey,
          };
        }
      }

      const billingOptions = {
        speakerId: params.speakerId,
        transcriptionQuality: params.transcriptionQuality,
      };
      const knownDurationSeconds = normalizeDurationSeconds(
        params.durationSeconds,
      );
      const bundledVideo =
        params.transcriptionQuality !== "premium" &&
        (params.action === "tiktok_video_transcription" ||
          (params.action === "media_transcription" &&
            typeof params.details?.contentType === "string" &&
            isDurationPricedVideo(params.details.contentType)));
      const prepaidAtSave = bundledVideo && !selfHosted;
      // The source duration was already priced at insert. A slightly longer
      // transcript must not move this video into the next billing block.
      if (prepaidAtSave && knownDurationSeconds > 0) return NO_CHARGE;
      const otherSeconds =
        bundledVideo && typeof params.details?.otherVideoSeconds === "number"
          ? params.details.otherVideoSeconds
          : 0;
      const price = (seconds: number) =>
        Math.max(
          bundledVideo ? VIDEO_SAVE_MINIMUM_MICROS : 0,
          getTranscriptionUsageMicrosForDurationSeconds(
            seconds + otherSeconds,
            billingOptions,
          ),
        );
      const prepaid = prepaidAtSave || otherSeconds > 0 ? price(0) : 0;
      // An unknown duration is checked against the smallest billable block.
      yield* attempt(() =>
        billing.assertCanStartSaveStep(
          userId,
          price(knownDurationSeconds || 1) - prepaid,
        ),
      );

      let charged = false;
      return {
        complete: (completion) =>
          Effect.gen(function* () {
            if (charged) return;
            const billableDurationSeconds = Math.max(
              knownDurationSeconds,
              normalizeDurationSeconds(completion?.transcribedDurationSeconds),
            );
            yield* attempt(() =>
              billing.chargeUsageBalance({
                userId,
                usageMicros: price(billableDurationSeconds) - prepaid,
                action: params.action,
                details: {
                  ...params.details,
                  durationSeconds: billableDurationSeconds,
                },
                // The provider has already been paid for this transcript.
                allowPartial: true,
              }),
            );
            charged = true;
          }),
      };
    });
  }
}

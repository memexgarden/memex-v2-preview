import type {
  EnrichContentResult,
  RecoverableEnrichContentOutput,
} from "../../core/utils/deferred-enrichment";

/** Waits for both parts of an enrichment that can finish in the background. */
export async function settleEnrichment(result: EnrichContentResult): Promise<{
  required?: RecoverableEnrichContentOutput;
  background: RecoverableEnrichContentOutput;
}> {
  if (!("requiredResult" in result)) {
    return { background: result };
  }

  const required = await result.requiredResult;
  const background = await result.backgroundResult;
  if (!background) {
    throw new Error("The enrichment has no background result");
  }
  return { required, background };
}

import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";

function supportedThinkingLevels(model: AiRuntimeModel | undefined): string[] {
  const efforts = model?.metadata?.supportedReasoningEfforts;
  const supported = new Set(
    Array.isArray(efforts)
      ? efforts.flatMap((effort) =>
          typeof effort === "string" && effort.trim()
            ? [effort === "off" ? "none" : effort]
            : [],
        )
      : [],
  );
  if (
    model?.metadata?.supportsNoThinking === true ||
    (model?.supportsThinking === false &&
      model.metadata?.supportsNoThinking !== false)
  )
    supported.add("none");
  if (model?.metadata?.supportsNoThinking === false) supported.delete("none");
  const levels = [
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
    "on",
  ];
  return levels.filter((level) => supported.has(level));
}

export function resolveModelThinkingLevel(
  model: AiRuntimeModel | undefined,
  requestedLevel: string,
): string | undefined {
  if (requestedLevel === "auto") return undefined;
  const requested = requestedLevel === "off" ? "none" : requestedLevel;
  const supported = supportedThinkingLevels(model);
  if (supported.includes(requested)) return requested;
  const thinkingLevels = supported.filter((level) => level !== "none");
  // OpenRouter takes every effort and maps one a reasoning model lacks to
  // its nearest, so a model whose catalog entry lists none gets the
  // requested one.
  if (
    model?.provider === "openrouter" &&
    model.supportsThinking !== false &&
    requested !== "none" &&
    !thinkingLevels.length
  )
    return requested;
  if (!supported.length)
    throw new Error(
      "The selected model has no cached supported thinking modes. Refresh the account models or choose a model with known thinking capabilities.",
    );
  if (requested === "none" || !thinkingLevels.length) return supported[0];
  // For graded thinking levels, use the nearest supported level. Prefer
  // the higher level on a tie.
  const order = GRADED_THINKING_LEVELS.indexOf(requested);
  const graded = thinkingLevels.filter((level) =>
    GRADED_THINKING_LEVELS.includes(level),
  );
  if (order < 0 || !graded.length) return thinkingLevels[0];
  return graded.reduce((nearest, level) => {
    const distance = Math.abs(GRADED_THINKING_LEVELS.indexOf(level) - order);
    const nearestDistance = Math.abs(
      GRADED_THINKING_LEVELS.indexOf(nearest) - order,
    );
    return distance <= nearestDistance ? level : nearest;
  });
}

const GRADED_THINKING_LEVELS = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];

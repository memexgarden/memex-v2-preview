import type { BrowserClient } from "@sentry/browser";
import { diagnosticKey } from "@app/common/features/core/errors/diagnostics";
import { privateSentryEvent } from "@app/common/features/error-handling/utils/failure-report";

type BeforeSend = NonNullable<
  ConstructorParameters<typeof BrowserClient>[0]["beforeSend"]
>;

const modelFallbacks = new Set([
  "search:rewrite-model-fallback",
  "search:rerank-openrouter-model-fallback",
  "search:rerank-openrouter-invalid-response-model-fallback",
]);

function isLabel(value: unknown, pattern: RegExp): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    pattern.test(value) &&
    diagnosticKey(value) === value &&
    !/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i.test(value)
  );
}

// Functions share chunks, and a position means nothing without its file. The
// file names come from the build and hold no local path.
function functionStack(error: unknown): string | null {
  const stack = error instanceof Error ? error.stack : undefined;
  if (!stack || !/\/functions\/[\w-]+\/[\w.-]+\.mjs:/.test(stack)) return null;
  return stack
    .split("\n")
    .slice(0, 24)
    .flatMap(
      (line) =>
        line.match(/\/functions\/([\w-]+\/[\w.-]+\.mjs:\d+:\d+)\)?$/)?.[1] ??
        line.match(/:\d+:\d+\)?$/)?.[0] ??
        [],
    )
    .join("\n");
}

export const backendSentryEvent: BeforeSend = (event, hint) => {
  // The Railway fingerprint contains the same webhook input as the title.
  const railway = event.tags?.context === "railway-deployment-webhook";
  const report = privateSentryEvent(
    railway ? { ...event, fingerprint: undefined } : event,
    hint,
  );
  if (report?.level !== "error") return report;

  const { tags, extra } = report;
  const functionName = event.tags?.function;
  if (isLabel(functionName, /^[a-z0-9-]+$/)) tags.function = functionName;
  const stack = functionStack(hint.originalException);
  if (stack) extra.stack = stack;
  if (railway) {
    const service = event.tags?.railway_service;
    const type = event.tags?.railway_event_type;
    const environment = event.tags?.railway_environment;
    if (
      (type === "Deployment.failed" || type === "Deployment.crashed") &&
      isLabel(service, /^[\w.-]+$/) &&
      typeof environment === "string" &&
      environment.toLowerCase() === "production"
    ) {
      tags.railway_service = service;
      tags.railway_event_type = type;
      tags.railway_environment = environment;
      report.fingerprint = ["railway-deployment-failure", type, service];
      report.exception.values = [
        {
          type: "RailwayDeploymentFailure",
          value: `${type} for Railway service ${service}`,
        },
      ];
      const { branch, commitHash, deploymentId } = event.extra ?? {};
      if (isLabel(branch, /^[\w.-]+(?:\/[\w.-]+)*$/)) extra.branch = branch;
      if (
        typeof commitHash === "string" &&
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commitHash)
      ) {
        extra.commitHash = commitHash;
      }
      if (
        typeof deploymentId === "string" &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(deploymentId)
      ) {
        extra.deploymentId = deploymentId;
      }
    }
  } else if (tags.context && modelFallbacks.has(tags.context)) {
    if (event.tags?.degraded === "true") tags.degraded = "true";
    for (const key of ["primaryModel", "fallbackModel"]) {
      const model = event.tags?.[key] ?? event.extra?.[key];
      if (isLabel(model, /^[\w.-]+\/[\w.-]+(?::[\w.-]+)?$/)) {
        tags[key] = model;
        extra[key] = model;
      }
    }
  }
  return report;
};

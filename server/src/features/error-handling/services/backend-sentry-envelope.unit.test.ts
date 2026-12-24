import type { BrowserClient } from "@sentry/browser";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import {
  OPENROUTER_RERANK_MODEL,
  OPENROUTER_RERANK_FALLBACK_MODEL,
} from "../../search/logic/types";
import {
  QUERY_REWRITE_FALLBACK_MODEL,
  resolveQueryRewriteModel,
} from "../../open-router/types";
import { RailwayDeploymentWebhookLogic } from "../../railway-monitoring/logic/railway-deployment-webhook-logic";
import type { BackendSentryCaptureOptions } from "../types";
import { BackendSentryService } from "./backend-sentry-service";

type Transport = ReturnType<
  ConstructorParameters<typeof BrowserClient>[0]["transport"]
>;
const envelopes = vi.hoisted(() => [] as Parameters<Transport["send"]>[0][]);

vi.mock("@sentry/browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sentry/browser")>()),
  makeFetchTransport: (): Transport => ({
    send: async (envelope) => {
      envelopes.push(envelope);
      return { statusCode: 200 };
    },
    flush: async () => true,
  }),
}));

function createService() {
  return new BackendSentryService({
    dsn: "https://public@sentry.invalid/1",
    isEnabled: () => true,
    getEnvironment: () => "production",
  });
}

beforeEach(() => {
  vi.stubEnv("MEMEX_DISABLE_SENTRY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  envelopes.length = 0;
});

const report = (options: BackendSentryCaptureOptions) =>
  Effect.runPromise(
    createService().captureExceptionAndFlush(
      new Error(import.meta.url),
      options,
    ),
  );

function sentEvent() {
  expect(envelopes).toHaveLength(1);
  const payload = JSON.stringify(envelopes);
  expect(payload).not.toContain(import.meta.url);
  expect(payload).not.toContain(LOCAL_LANDING_DEMO_OWNER_USER_ID);
  return envelopes[0]![1][0]![1];
}

it("keeps the failed service in the Railway alert without the commit text or author", async () => {
  const logic = new RailwayDeploymentWebhookLogic({
    storage: {},
    services: { backendSentry: createService() },
  });
  const service = "memex-provider-runtime";
  const type = "Deployment.failed";
  // The public template revision from template-version.json.
  const commitHash = "40000f57881a1184cfba5be9d9ef14154a51bb8a";
  const branch = "main";
  await Effect.runPromise(
    logic.handle({
      type,
      resource: {
        service: { name: service },
        environment: { name: "production" },
        workspace: { name: import.meta.url },
      },
      details: {
        branch,
        commitHash,
        commitMessage: import.meta.url,
        commitAuthor: import.meta.url,
      },
    }),
  );
  expect(sentEvent()).toMatchObject({
    tags: {
      railway_service: service,
      railway_event_type: type,
      railway_environment: "production",
    },
    extra: { branch, commitHash },
    exception: {
      values: [
        {
          type: "RailwayDeploymentFailure",
          value: expect.stringContaining(service),
        },
      ],
    },
    fingerprint: ["railway-deployment-failure", type, service],
  });
});

it("keeps the rewrite model pair without failure text or user identifiers", async () => {
  const primaryModel = resolveQueryRewriteModel();
  const fallbackModel = QUERY_REWRITE_FALLBACK_MODEL;
  const tags = { degraded: "true", primaryModel, fallbackModel };
  await report({
    context: "search:rewrite-model-fallback",
    tags: { ...tags, userId: LOCAL_LANDING_DEMO_OWNER_USER_ID },
    extras: {
      primaryModel,
      fallbackModel,
      failureReason: import.meta.url,
      userId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    },
  });
  expect(sentEvent()).toMatchObject({
    tags,
    extra: { primaryModel, fallbackModel },
  });
});

it("drops invalid operational fields even from a Railway fingerprint", async () => {
  const service = "a".repeat(256);
  await report({
    context: "railway-deployment-webhook",
    tags: {
      railway_service: service,
      railway_event_type: "Deployment.crashed",
      railway_environment: "production",
    },
    extras: { branch: import.meta.url, commitHash: import.meta.url },
    fingerprint: ["railway-deployment-failure", import.meta.url, service],
  });
  expect(JSON.stringify(sentEvent())).not.toContain(service);
});

it("keeps rerank model identifiers supplied only in extras", async () => {
  const extras = {
    primaryModel: OPENROUTER_RERANK_MODEL,
    fallbackModel: OPENROUTER_RERANK_FALLBACK_MODEL,
  };
  await report({
    context: "search:rerank-openrouter-model-fallback",
    extras,
  });
  expect(sentEvent()).toMatchObject({ tags: extras, extra: extras });
});

it("rejects private values even under allowed model keys", async () => {
  await report({
    context: "search:rewrite-model-fallback",
    tags: {
      primaryModel: `openai/${LOCAL_LANDING_DEMO_OWNER_USER_ID}`,
      fallbackModel: import.meta.url,
    },
  });
  const event = sentEvent();
  expect(event).not.toHaveProperty("tags.primaryModel");
  expect(event).not.toHaveProperty("tags.fallbackModel");
});

it("keeps a valid crash alert when optional deployment metadata contains private data", async () => {
  const service = "memex-provider-runtime";
  await report({
    context: "railway-deployment-webhook",
    tags: {
      railway_service: service,
      railway_event_type: "Deployment.crashed",
      railway_environment: "production",
    },
    extras: {
      branch: `users/${LOCAL_LANDING_DEMO_OWNER_USER_ID}`,
      commitHash: import.meta.url,
      deploymentId: import.meta.url,
    },
  });
  const event = sentEvent();
  expect(event).toHaveProperty("tags.railway_service", service);
  expect(event).not.toHaveProperty("extra.branch");
  expect(event).not.toHaveProperty("extra.commitHash");
  expect(event).not.toHaveProperty("extra.deploymentId");
});

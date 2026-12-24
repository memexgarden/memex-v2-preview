import { V1SubscriberGrantLogic } from "~/features/entitlements/logic/v1-subscriber-grant-logic";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { getEnv } from "~/features/core/utils/env";
import { initializeUser } from "~/features/auth/utils/create-new-user";
import { AgentCreateUserLogic } from "~/features/entitlements/logic/agent-create-user-logic";
import { ensureMcpApiKeyEffect } from "~/features/agent-actions/utils/ensure-mcp-api-key";
import type { EntitlementsFunctionWorkflowDeps } from "../handlers/entitlements-workflow-types";
import type {
  BackendLogicDeps,
  BackendLogicProps,
  UserInitializationWorkflow,
} from "../handlers/types";

export function createAgentCreateUserWorkflow({
  storage,
  services,
  getServerTimestamp,
  users,
  v1SubscriberGrant,
}: Pick<BackendLogicDeps, "storage" | "services" | "getServerTimestamp"> & {
  users: ConstructorParameters<typeof AgentCreateUserLogic>[0]["users"];
  v1SubscriberGrant: Pick<V1SubscriberGrantLogic, "grantIfEligible">;
}): EntitlementsFunctionWorkflowDeps["agentCreateUserWorkflow"] {
  return {
    serviceToken: getEnv("AGENT_SERVICE_TOKEN"),
    logic: new AgentCreateUserLogic({
      storage,
      services,
      users,
      getServerTimestamp,
      ensureMcpApiKey: (userId) => ensureMcpApiKeyEffect(userId, users),
      initializeUser: (input) =>
        initializeUser({
          ...input,
          grantV1Subscriber: (params) =>
            runBoundaryEffect(v1SubscriberGrant.grantIfEligible(params)),
          storage,
          services,
        }),
    }),
  };
}

export function createUserInitializationWorkflow(
  v1SubscriberGrant: Pick<V1SubscriberGrantLogic, "grantIfEligible">,
): UserInitializationWorkflow {
  return {
    initializeUser: (input) =>
      initializeUser({
        ...input,
        grantV1Subscriber: (params) =>
          runBoundaryEffect(v1SubscriberGrant.grantIfEligible(params)),
      }),
  };
}

export function createV1SubscriberGrant({
  storage,
  services,
}: BackendLogicProps<"entitlements", "stripe">): V1SubscriberGrantLogic {
  return new V1SubscriberGrantLogic({
    storage: { entitlements: storage.entitlements },
    services,
  });
}

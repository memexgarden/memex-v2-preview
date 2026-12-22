import type { V1SubscriberGrantLogic } from "~/features/entitlements/logic/v1-subscriber-grant-logic";
import { getEnv } from "~/features/core/utils/env";
import { initializeUser } from "~/features/auth/utils/create-new-user";
import { AgentCreateUserLogic } from "~/features/entitlements/logic/agent-create-user-logic";
import type { EntitlementsFunctionWorkflowDeps } from "../handlers/entitlements-workflow-types";
import type {
  BackendLogicDeps,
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
      initializeUser: (input) =>
        initializeUser({
          ...input,
          grantV1Subscriber: (params) =>
            v1SubscriberGrant.grantIfEligible(params),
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
          v1SubscriberGrant.grantIfEligible(params),
      }),
  };
}

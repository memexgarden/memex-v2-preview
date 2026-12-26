import type { Effect } from "effect";

export type RailwayDeploymentWebhookEvent = {
  type: string;
  severity?: string;
  timestamp?: string;
  details?: {
    branch?: string;
    commitAuthor?: string;
    commitHash?: string;
    commitMessage?: string;
    id?: string;
    source?: string;
    status?: string;
  };
  resource: {
    deployment?: { id?: string };
    environment: { id?: string; name: string; isEphemeral?: boolean };
    project?: { id?: string; name?: string };
    service: { id?: string; name: string };
    workspace?: { id?: string; name?: string };
  };
};

export type RailwayDeploymentWebhookWorkflow = {
  secret: string;
  handle(event: RailwayDeploymentWebhookEvent): Effect.Effect<
    {
      alerted: boolean;
      reason?: "environment-ignored" | "event-ignored";
    },
    unknown
  >;
};

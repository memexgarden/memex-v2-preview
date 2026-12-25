/* global process, fetch, AbortSignal */
import { Clock, Effect, Schedule } from "effect";
import { io } from "./backup-retention.mjs";
import { isSelfHostedOpsEnabled } from "./supervisor.mjs";

const defaultApiUrl = "https://backboard.railway.com/graphql/v2";
const defaultDeploymentTimeoutMs = 15 * 60 * 1000;
const deploymentPollInterval = "5 seconds";
const automaticDeploymentGraceMs = 15_000;

const failedDeploymentStates = new Set([
  "CANCELLED",
  "CRASHED",
  "FAILED",
  "REMOVED",
  "SKIPPED",
]);

const MANAGED_SERVICE_ORDER = [
  "migrate",
  "memex-workers",
  "memex-auth",
  "functions-always-on",
  "functions-serverless",
  "memex-storage-gateway",
  "object-storage",
  "memex-provider-runtime",
  "memex-gateway",
  "rest",
  "realtime",
  "qdrant",
  "memex-caddy",
  // Restart the update coordinator last.
  "memex-core",
  "memex-server",
];

const LAUNCHER_TO_RAILWAY_SERVICE_NAMES = {
  postgres: ["db"],
  rest: ["rest"],
  qdrant: ["qdrant"],
  realtime: ["realtime"],
  gateway: ["memex-gateway", "memex-caddy"],
  "object-storage": ["object-storage"],
  workers: ["memex-workers"],
  core: [
    "memex-core",
    "memex-server",
    "memex-auth",
    "memex-storage-gateway",
    "functions-always-on",
    "functions-serverless",
    "memex-functions",
  ],
  auth: ["memex-core", "memex-auth"],
  "storage-gateway": ["memex-core", "memex-storage-gateway"],
  "functions-always-on": [
    "memex-core",
    "functions-always-on",
    "memex-functions",
  ],
  "functions-serverless": ["memex-core", "functions-serverless"],
  "provider-runtime": ["memex-provider-runtime"],
  server: ["memex-core", "memex-server"],
  "public-proxy": ["memex-caddy"],
};

function requiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Railway updates require ${name}`);
  return value;
}

function deploymentTimeoutMs() {
  const configured = Number(process.env.MEMEX_RAILWAY_DEPLOYMENT_TIMEOUT_MS);
  return Number.isInteger(configured) && configured >= 60_000
    ? configured
    : defaultDeploymentTimeoutMs;
}

function releaseEnvironment(release) {
  return {
    MEMEX_SERVER_VERSION: release.version,
    MEMEX_MIN_EXTENSION_VERSION: release.minExtensionVersion,
    MEMEX_MAX_EXTENSION_VERSION: release.maxExtensionVersion,
    MEMEX_RECOMMENDED_EXTENSION_VERSION: release.recommendedExtensionVersion,
    MEMEX_SCHEMA_VERSION: String(release.schemaVersion),
    MEMEX_COMPATIBILITY_RECORD_ID: `${release.version}:protocol-${release.protocolVersion}`,
  };
}

function deploymentTargets(services) {
  const byName = new Map(services.map((service) => [service.name, service]));
  const hasPrimaryControlService =
    byName.has("memex-core") || byName.has("memex-server");
  if (!hasPrimaryControlService) {
    throw new Error(
      "Railway project is missing the required memex-core (or legacy memex-server) service",
    );
  }
  const targets = [];
  for (const name of MANAGED_SERVICE_ORDER) {
    const service = byName.get(name);
    if (!service) continue;
    targets.push(service);
  }
  return targets;
}

const attempt = (work) => Effect.try({ try: work, catch: (error) => error });

/** Railway answered, and the same request would get the same answer. */
class RailwayRefusal extends Error {}

function createRailwayClient() {
  const token = requiredEnvironment("MEMEX_RAILWAY_PROJECT_TOKEN");
  const apiUrl = process.env.MEMEX_RAILWAY_API_URL?.trim() || defaultApiUrl;

  const request = (query, variables = {}) =>
    io(async (signal) => {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "project-access-token": token,
        },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
      if (!response.ok) {
        const isRefusal =
          response.status < 500 && ![408, 429].includes(response.status);
        throw Object.assign(
          new (isRefusal ? RailwayRefusal : Error)(
            `Railway API returned ${response.status} ${response.statusText}`,
          ),
          { status: response.status },
        );
      }
      const result = await response.json().catch(() => {
        // The parser quotes the answer, which can hold secret variables.
        throw new Error("Railway API sent an answer that cannot be read");
      });
      if (result.errors?.length) {
        throw new RailwayRefusal(
          `Railway API rejected the operation: ${result.errors
            .map((error) => error.message)
            .join("; ")}`,
        );
      }
      return result.data;
    });

  return {
    request,
    /** Sends a change. A stop waits for its answer. */
    write: (query, variables) =>
      Effect.uninterruptible(request(query, variables)),
  };
}

/**
 * Repeats a read that got no answer, because a half-finished update is worse
 * than a late one. Never use it for a mutation: Railway can have accepted it.
 */
const repeatRead = Effect.fnUntraced(function* (read, params) {
  const deadline =
    params.deadline ?? (yield* Clock.currentTimeMillis) + deploymentTimeoutMs();
  let isFirst = true;
  return yield* read.pipe(
    Effect.retry({
      schedule: Schedule.spaced(deploymentPollInterval),
      while: (error) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          if (error instanceof RailwayRefusal || now >= deadline) return false;
          if (isFirst) {
            params.log(
              `Railway did not answer (${error.status ? `HTTP ${error.status}` : "no usable answer"}), asking again`,
            );
          }
          isFirst = false;
          return true;
        }),
    }),
  );
});

const loadContext = Effect.fnUntraced(function* (client) {
  const tokenData = yield* client.request(`
        query MemexRailwayProjectToken {
            projectToken {
                projectId
                environmentId
            }
        }
    `);
  const projectId = tokenData.projectToken?.projectId;
  const environmentId = tokenData.projectToken?.environmentId;
  if (!projectId || !environmentId) {
    return yield* Effect.fail(
      new Error(
        "MEMEX_RAILWAY_PROJECT_TOKEN must be a project token for this Railway environment",
      ),
    );
  }
  if (
    process.env.RAILWAY_PROJECT_ID &&
    process.env.RAILWAY_PROJECT_ID !== projectId
  ) {
    return yield* Effect.fail(
      new Error("Railway project token belongs to another project"),
    );
  }
  if (
    process.env.RAILWAY_ENVIRONMENT_ID &&
    process.env.RAILWAY_ENVIRONMENT_ID !== environmentId
  ) {
    return yield* Effect.fail(
      new Error("Railway project token belongs to another environment"),
    );
  }

  const projectData = yield* client.request(
    `
            query MemexRailwayServices($projectId: String!) {
                project(id: $projectId) {
                    services {
                        edges {
                            node {
                                id
                                name
                            }
                        }
                    }
                }
            }
        `,
    { projectId },
  );
  const services = projectData.project?.services?.edges?.map(
    (edge) => edge.node,
  );
  if (!Array.isArray(services)) {
    return yield* Effect.fail(
      new Error("Railway project services could not be loaded"),
    );
  }
  return { projectId, environmentId, services };
});

const loadServiceInstance = Effect.fnUntraced(function* (params) {
  const { serviceId, environmentId } = params;
  const data = yield* repeatRead(
    params.client.request(
      `
            query MemexRailwayServiceInstance(
                $serviceId: String!
                $environmentId: String!
            ) {
                serviceInstance(
                    serviceId: $serviceId
                    environmentId: $environmentId
                ) {
                    source {
                        repo
                    }
                    latestDeployment {
                        id
                        status
                    }
                }
            }
        `,
      { serviceId, environmentId },
    ),
    params,
  );
  if (!data.serviceInstance) {
    return yield* Effect.fail(
      new Error(`Railway service instance ${serviceId} was not found`),
    );
  }
  return data.serviceInstance;
});

const loadVariables = Effect.fnUntraced(function* (params, context, serviceId) {
  const data = yield* repeatRead(
    params.client.request(
      `
            query MemexRailwayVariables(
                $projectId: String!
                $environmentId: String!
                $serviceId: String
            ) {
                variables(
                    projectId: $projectId
                    environmentId: $environmentId
                    serviceId: $serviceId
                )
            }
        `,
      {
        projectId: context.projectId,
        environmentId: context.environmentId,
        serviceId,
      },
    ),
    params,
  );
  return data.variables ?? {};
});

const updateVariables = Effect.fnUntraced(
  function* (client, context, serviceId, variables) {
    yield* client.write(
      `
            mutation MemexRailwayVariableCollectionUpsert(
                $input: VariableCollectionUpsertInput!
            ) {
                variableCollectionUpsert(input: $input)
            }
        `,
      {
        input: {
          projectId: context.projectId,
          environmentId: context.environmentId,
          serviceId,
          variables,
          replace: false,
          skipDeploys: true,
        },
      },
    );
  },
);

const deployService = Effect.fnUntraced(
  function* (client, environmentId, serviceId) {
    const data = yield* client.write(
      `
            mutation MemexRailwayServiceDeploy(
                $serviceId: String!
                $environmentId: String!
            ) {
                serviceInstanceDeployV2(
                    serviceId: $serviceId
                    environmentId: $environmentId
                )
            }
        `,
      { serviceId, environmentId },
    );
    return data.serviceInstanceDeployV2;
  },
);

const waitForNewDeployment = Effect.fnUntraced(function* (params) {
  const deadline =
    (yield* Clock.currentTimeMillis) + automaticDeploymentGraceMs;
  while ((yield* Clock.currentTimeMillis) < deadline) {
    const instance = yield* loadServiceInstance(params);
    if (
      instance.latestDeployment?.id &&
      instance.latestDeployment.id !== params.previousDeploymentId
    ) {
      return instance.latestDeployment.id;
    }
    yield* Effect.sleep("1 second");
  }
  return null;
});

const waitForSuccessfulDeployment = Effect.fnUntraced(function* (params) {
  const deadline = (yield* Clock.currentTimeMillis) + deploymentTimeoutMs();
  while ((yield* Clock.currentTimeMillis) < deadline) {
    const instance = yield* loadServiceInstance({ ...params, deadline });
    const deployment = instance.latestDeployment;
    if (deployment?.id === params.deploymentId) {
      if (
        params.serviceName === "migrate"
          ? deployment.status === "COMPLETED"
          : deployment.status === "SUCCESS"
      )
        return;
      if (failedDeploymentStates.has(deployment.status)) {
        return yield* Effect.fail(
          new Error(
            `Railway deployment for ${params.serviceName} ended in ${deployment.status}`,
          ),
        );
      }
    }
    yield* Effect.sleep(deploymentPollInterval);
  }
  return yield* Effect.fail(
    new Error(
      `Railway deployment for ${params.serviceName} did not become ready in time`,
    ),
  );
});

const redeployService = Effect.fnUntraced(function* (params) {
  const service = {
    client: params.client,
    environmentId: params.context.environmentId,
    serviceId: params.service.id,
    log: params.log,
  };
  const before = yield* loadServiceInstance(service);
  let deploymentId = yield* waitForNewDeployment({
    ...service,
    previousDeploymentId: before.latestDeployment?.id,
  });
  if (!deploymentId) {
    params.log(`Deploying Railway service ${params.service.name}`);
    deploymentId = yield* deployService(
      params.client,
      params.context.environmentId,
      params.service.id,
    );
  }
  yield* waitForSuccessfulDeployment({
    ...service,
    serviceName: params.service.name,
    deploymentId,
  });
});

export const applyRailwayRelease = Effect.fnUntraced(function* (params) {
  if (
    !isSelfHostedOpsEnabled(process.env) ||
    process.env.MEMEX_MANAGED_DEPLOYMENT?.trim().toLowerCase() === "false"
  ) {
    return yield* Effect.fail(
      new Error(
        "Railway self-updates are disabled (MEMEX_MANAGED_DEPLOYMENT=false or MEMEX_ENABLE_SELF_HOSTED_OPS=false)",
      ),
    );
  }
  const client = yield* attempt(createRailwayClient);
  const context = yield* loadContext(client);
  const targets = yield* attempt(() => deploymentTargets(context.services));
  const server =
    targets.find((target) => target.name === "memex-core") ??
    targets.find((target) => target.name === "memex-server");
  const currentVariables = yield* loadVariables(
    { ...params, client },
    context,
    server.id,
  );
  const previousVersion = currentVariables.MEMEX_SERVER_VERSION?.trim() || null;
  if (params.recordPreviousVersion) {
    yield* io(() => params.recordPreviousVersion(previousVersion));
  }

  const desiredVariables = releaseEnvironment(params.release);
  const variablesChanged = Object.entries(desiredVariables).some(
    ([name, value]) => currentVariables[name] !== value,
  );
  if (variablesChanged) {
    params.log("Updating Railway release variables");
    yield* updateVariables(client, context, server.id, desiredVariables);
  }

  for (const target of targets) {
    yield* redeployService({
      client,
      context,
      service: target,
      log: params.log,
    });
  }

  return { previousVersion };
});

const updateServiceInstanceSleep = Effect.fnUntraced(
  function* (client, environmentId, serviceId, sleepApplication) {
    yield* client.write(
      `
            mutation MemexRailwayServiceInstanceSleepUpdate(
                $serviceId: String!
                $environmentId: String!
                $input: ServiceInstanceUpdateInput!
            ) {
                serviceInstanceUpdate(
                    serviceId: $serviceId
                    environmentId: $environmentId
                    input: $input
                )
            }
        `,
      {
        serviceId,
        environmentId,
        input: { sleepApplication },
      },
    );
  },
);

function parseIdleSleepSetting(envVars) {
  const raw = envVars?.MEMEX_IDLE_SLEEP_MINUTES;
  if (raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  return /^\d+$/.test(trimmed) && Number.parseInt(trimmed, 10) > 0;
}

function resolvePerformanceRailwayTargets({
  services,
  restartServices,
  profiles,
  envVars,
}) {
  const byName = new Map(services.map((service) => [service.name, service]));
  const byRailwayId = new Map();
  const ordered = [];
  const qdrantSleepApplication = parseIdleSleepSetting(envVars);

  for (const launcherService of restartServices) {
    const candidateNames = LAUNCHER_TO_RAILWAY_SERVICE_NAMES[launcherService];
    if (!candidateNames) {
      throw new Error(
        `No Railway service mapping defined for launcher service "${launcherService}"`,
      );
    }
    const matched = candidateNames
      .map((name) => byName.get(name))
      .filter(Boolean);
    if (matched.length === 0) {
      throw new Error(
        `Railway project is missing a service for launcher target "${launcherService}" (expected: ${candidateNames.join(" or ")})`,
      );
    }
    const serviceVariables = {};
    for (const setting of profiles.settings) {
      // Railway does not wake exited processes, and Realtime keeps DB
      // heartbeats; never push MEMEX_IDLE_SLEEP_MINUTES or
      // MEMEX_REALTIME_IDLE_SLEEP_MINUTES as env vars on Railway.
      // Qdrant uses Railway App Sleeping (sleepApplication).
      if (
        setting.env === "MEMEX_IDLE_SLEEP_MINUTES" ||
        setting.env === "MEMEX_REALTIME_IDLE_SLEEP_MINUTES"
      ) {
        continue;
      }
      if (
        Array.isArray(setting.restartServices) &&
        setting.restartServices.includes(launcherService) &&
        envVars[setting.env] !== undefined
      ) {
        serviceVariables[setting.env] = envVars[setting.env];
      }
    }
    const sleepApplication =
      launcherService === "qdrant" ? qdrantSleepApplication : undefined;
    const hasIdleSleepChange =
      qdrantSleepApplication !== undefined ||
      envVars?.MEMEX_REALTIME_IDLE_SLEEP_MINUTES !== undefined;
    if (
      hasIdleSleepChange &&
      Object.keys(serviceVariables).length === 0 &&
      sleepApplication === undefined
    ) {
      continue;
    }
    for (const railwayService of matched) {
      let entry = byRailwayId.get(railwayService.id);
      if (!entry) {
        entry = {
          service: railwayService,
          variables: {},
          sleepApplication: undefined,
        };
        byRailwayId.set(railwayService.id, entry);
        ordered.push(entry);
      }
      Object.assign(entry.variables, serviceVariables);
      if (sleepApplication !== undefined) {
        entry.sleepApplication = sleepApplication;
      }
    }
  }

  return ordered;
}

export const applyRailwayPerformance = Effect.fnUntraced(function* (params) {
  if (
    !isSelfHostedOpsEnabled(process.env) ||
    process.env.MEMEX_MANAGED_DEPLOYMENT?.trim().toLowerCase() === "false"
  ) {
    return yield* Effect.fail(
      new Error(
        "Railway self-hosted operations are disabled (MEMEX_MANAGED_DEPLOYMENT=false or MEMEX_ENABLE_SELF_HOSTED_OPS=false)",
      ),
    );
  }
  const client = yield* attempt(createRailwayClient);
  const context = yield* loadContext(client);
  const targets = yield* attempt(() =>
    resolvePerformanceRailwayTargets({
      services: context.services,
      restartServices: params.restartServices,
      profiles: params.profiles,
      envVars: params.envVars,
    }),
  );

  const updatedServices = [];
  for (const target of targets) {
    const desiredEntries = Object.entries(target.variables);
    if (desiredEntries.length > 0) {
      const currentVariables = yield* loadVariables(
        { ...params, client },
        context,
        target.service.id,
      );
      const variablesChanged = desiredEntries.some(
        ([name, value]) => currentVariables[name] !== value,
      );
      if (variablesChanged) {
        params.log(
          `Updating Railway performance variables for ${target.service.name}`,
        );
        yield* updateVariables(
          client,
          context,
          target.service.id,
          target.variables,
        );
      }
    }
    if (target.sleepApplication !== undefined) {
      params.log(
        `${target.sleepApplication ? "Enabling" : "Disabling"} Railway App Sleeping for ${target.service.name}`,
      );
      yield* updateServiceInstanceSleep(
        client,
        context.environmentId,
        target.service.id,
        target.sleepApplication,
      );
    }
    yield* redeployService({
      client,
      context,
      service: target.service,
      log: params.log,
    });
    updatedServices.push(target.service.name);
  }

  return { updatedServices };
});

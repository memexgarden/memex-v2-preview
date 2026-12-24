import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import {
  MEMEX_PERFORMANCE_SETTINGS_VERSION,
  buildPerformanceUpdateSchema,
  memexPerformanceCatalogueSchema,
  type MemexPerformanceCatalogue,
  type MemexPerformanceSettingValue,
  type MemexPerformanceSettingsDocument,
  type MemexPerformanceStatusResponse,
} from "@app/common/features/self-hosting/utils/performance";
import performanceProfilesJson from "../../../../launcher/performance-profiles.json" with { type: "json" };
import type { SelfHostedServerConfig } from "./config";
import { RequestBodyError } from "./http";
import type { PerformanceSettingsStorage } from "../storage/performance-settings-storage";

const performanceCatalogue: MemexPerformanceCatalogue =
  memexPerformanceCatalogueSchema.parse(performanceProfilesJson);

const performanceUpdateSchema =
  buildPerformanceUpdateSchema(performanceCatalogue);

function computeChangedSettingIds(params: {
  catalogue: MemexPerformanceCatalogue;
  current: MemexPerformanceSettingsDocument | null;
  nextValues: Record<string, MemexPerformanceSettingValue>;
}): string[] {
  if (!params.current) {
    return params.catalogue.settings.map((setting) => setting.id);
  }
  return params.catalogue.settings
    .filter(
      (setting) =>
        params.current?.values[setting.id] !== params.nextValues[setting.id],
    )
    .map((setting) => setting.id);
}

function computeRestartServices(params: {
  catalogue: MemexPerformanceCatalogue;
  changedSettingIds: string[];
}): string[] {
  const changedSet = new Set(params.changedSettingIds);
  const services: string[] = [];
  const seen = new Set<string>();
  for (const setting of params.catalogue.settings) {
    if (!changedSet.has(setting.id)) continue;
    for (const service of setting.restartServices) {
      if (!seen.has(service)) {
        seen.add(service);
        services.push(service);
      }
    }
  }
  return services;
}

export function createPerformanceRuntime(params: {
  config: SelfHostedServerConfig;
  storage: PerformanceSettingsStorage;
}) {
  const getStatus = (): Effect.Effect<
    MemexPerformanceStatusResponse,
    unknown
  > =>
    Effect.gen(function* () {
      const [current, pending, lastResult] = yield* Effect.all(
        [
          params.storage.readCurrentSettings(),
          params.storage.readPendingRequest(),
          params.storage.readLastResult(),
        ],
        { concurrency: "unbounded" },
      );
      return {
        catalogue: performanceCatalogue,
        current,
        pending,
        lastResult,
      };
    });

  return {
    getStatus,
    apply(
      adminEmail: string,
      input: unknown,
    ): Effect.Effect<MemexPerformanceStatusResponse, unknown> {
      return Effect.gen(function* () {
        const parsed = yield* Effect.try({
          try: () => performanceUpdateSchema.parse(input),
          catch: (error) => error,
        });
        const nextValues = parsed.values as Record<
          string,
          MemexPerformanceSettingValue
        >;

        yield* params.storage.enqueueWrite(
          Effect.gen(function* () {
            const pendingFiles = yield* params.storage.findPendingFilenames();
            if (pendingFiles.length > 0) {
              return yield* Effect.fail(
                new RequestBodyError(
                  "A performance settings change is already pending",
                  409,
                ),
              );
            }

            const current = yield* params.storage.readCurrentSettings();
            const changedSettingIds = computeChangedSettingIds({
              catalogue: performanceCatalogue,
              current,
              nextValues,
            });
            const restartServices = computeRestartServices({
              catalogue: performanceCatalogue,
              changedSettingIds,
            });

            const nowIso = new Date().toISOString();
            const requestId = randomUUID();
            const settings: MemexPerformanceSettingsDocument = {
              version: MEMEX_PERFORMANCE_SETTINGS_VERSION,
              preset: parsed.preset,
              values: nextValues,
              updatedAt: nowIso,
              updatedBy: adminEmail,
            };

            yield* params.storage.writeSettingsAndOperation({
              settings,
              operation: {
                requestId,
                instanceId: params.config.discovery.instanceId,
                requestedAt: nowIso,
                values: nextValues,
                changedSettingIds,
                restartServices,
              },
            });
          }),
        );

        return yield* getStatus();
      });
    },
  };
}

export type PerformanceRuntime = ReturnType<typeof createPerformanceRuntime>;

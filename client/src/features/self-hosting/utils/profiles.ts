import { z } from "zod";
import { getMemexInstanceAuthStorageKey } from "@app/common/features/core/utils/instance/instance-auth-storage-key";
import {
  memexCompatibilityStatusSchema,
  memexInstanceDiscoverySchema,
  type MemexInstanceDiscovery,
} from "@app/common/features/self-hosting/utils/contracts";

export const MEMEX_BACKEND_PROFILE_STORAGE_KEY =
  "memex-self-hosting:backend-profiles:v1";
export const MEMEX_PENDING_PAIRING_STORAGE_KEY =
  "memex-self-hosting:pending-pairing:v1";
export const MEMEX_COMPATIBILITY_STORAGE_KEY =
  "memex-self-hosting:compatibility:v1";

const memexBackendProfileSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["hosted", "self-hosted"]),
  discovery: memexInstanceDiscoverySchema,
  authStorageKey: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
  lastUsedAt: z.number().int().nonnegative(),
});

export type MemexBackendProfile = z.infer<typeof memexBackendProfileSchema>;

export const memexBackendProfileStoreSchema = z.object({
  schemaVersion: z.literal(1),
  defaultPublicOrigin: z.string().url().optional(),
  profiles: z.array(memexBackendProfileSchema),
  activeProfileId: z.string().uuid(),
});

export type MemexBackendProfileStore = z.infer<
  typeof memexBackendProfileStoreSchema
>;

export const memexStoredCompatibilitySchema = z.object({
  profileId: z.string().uuid(),
  status: memexCompatibilityStatusSchema,
  blocked: z.boolean(),
  componentToUpdate: z.enum(["extension", "server"]).nullable(),
  message: z.string().min(1),
  serverVersion: z.string().min(1),
  extensionVersion: z.string().min(1),
  checkedAt: z.number().int().nonnegative(),
  helpUrl: z.string().url().optional(),
});

export type MemexStoredCompatibility = z.infer<
  typeof memexStoredCompatibilitySchema
>;

/** The last answer of each server, by its profile ID. */
export type CompatibilityStore = Record<string, MemexStoredCompatibility>;

export const keepCompatibilityOfServers = (
  compatibility: CompatibilityStore,
  profiles: MemexBackendProfile[],
): CompatibilityStore =>
  Object.fromEntries(
    profiles.flatMap(({ id }) =>
      compatibility[id] ? [[id, compatibility[id]]] : [],
    ),
  );

export const MEMEX_SERVER_UPDATE_STORAGE_KEY =
  "memex-self-hosting:server-update:v1";

/** A server update that the extension requested and still follows. */
export const memexServerUpdateSchema = z.object({
  profileId: z.string().uuid(),
  fromVersion: z.string().min(1),
  requestedAt: z.number().int().nonnegative(),
  /** The server's last failed update before this request, to tell a new failure apart. */
  previousFailedAt: z.string().nullable(),
  status: z.enum(["running", "failed"]),
  error: z.string().min(1).nullable(),
});

export type MemexServerUpdate = z.infer<typeof memexServerUpdateSchema>;

export const MEMEX_SERVER_UPDATE_COMPLETED_STORAGE_KEY =
  "memex-self-hosting:server-update-completed:v1";

/** A finished server update, shown once on the settings page after the reload. */
export const memexServerUpdateCompletedSchema = z.object({
  profileId: z.string().uuid(),
  version: z.string().min(1),
  completedAt: z.number().int().nonnegative(),
  /** The settings page was open when the extension reloaded. */
  reopenSettings: z.boolean(),
});

export type MemexServerUpdateCompleted = z.infer<
  typeof memexServerUpdateCompletedSchema
>;

export function createMemexBackendProfile(params: {
  discovery: MemexInstanceDiscovery;
  kind: MemexBackendProfile["kind"];
  now?: number;
}): MemexBackendProfile {
  const discovery = memexInstanceDiscoverySchema.parse(params.discovery);
  const now = params.now ?? Date.now();

  return memexBackendProfileSchema.parse({
    id: discovery.instanceId,
    kind: params.kind,
    discovery,
    authStorageKey: getMemexInstanceAuthStorageKey(discovery),
    createdAt: now,
    lastUsedAt: now,
  });
}

export function permissionPatternForOrigin(origin: string): string {
  return `${new URL(origin).origin}/*`;
}

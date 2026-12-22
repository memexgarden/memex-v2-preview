// Kept apart from runtime-config.ts so boot-time code does not load zod.
export function getMemexInstanceAuthStorageKey(instance: {
  instanceId: string;
  publicOrigin: string;
}): string {
  return `memex-auth:${instance.instanceId}:${new URL(instance.publicOrigin).origin}`;
}

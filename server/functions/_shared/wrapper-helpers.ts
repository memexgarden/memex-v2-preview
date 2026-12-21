import { resolveApiRouting } from "~/features/self-hosting/runtime/api-routing.ts";

export function getApiUrl(): string {
  return resolveApiRouting((name) => process.env[name]).publicUrl;
}
export function isEmulator(): boolean {
  const url = getApiUrl();
  return (
    url.includes("127.0.0.1") ||
    url.includes("localhost") ||
    url.includes("10.0.2.2") ||
    url.includes("0.0.0.0")
  );
}

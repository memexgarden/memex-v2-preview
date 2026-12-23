export type SubscriptionLoginProvider = "chatgpt" | "claude" | "grok";

/** Reads, without consuming, which provider login a redirect back to this page resumes. */
export const peekPairingProvider = (): SubscriptionLoginProvider | null => {
  if (typeof window === "undefined") return null;
  const hash = new URLSearchParams(window.location.hash.slice(1));
  for (const provider of ["chatgpt", "claude", "grok"] as const) {
    if (hash.has(`${provider}_login`)) return provider;
  }
  return null;
};

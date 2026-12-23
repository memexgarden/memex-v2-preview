/** A page UI event and the sidebar command the app sends for it. */
const PAGE_INTENT_COMMAND_WINDOW_MS = 3_000;

/** A page UI event whose command from the app did not arrive yet. */
export interface PageIntent {
  at: number;
  /** The event passed its check and ran. */
  isAccepted: boolean;
}

function dropExpired(intents: PageIntent[], now: number): PageIntent[] {
  return intents.filter(
    (intent) => now - intent.at < PAGE_INTENT_COMMAND_WINDOW_MS,
  );
}

export function addPageIntent(
  intents: PageIntent[],
  intent: PageIntent,
): PageIntent[] {
  return [...dropExpired(intents, intent.at), intent].slice(-10);
}

/** The event that the command which arrives now belongs to, if any. */
export function takePageIntent(
  intents: PageIntent[],
  now: number,
): { intent: PageIntent | null; rest: PageIntent[] } {
  const [intent = null, ...rest] = dropExpired(intents, now);
  return { intent, rest };
}

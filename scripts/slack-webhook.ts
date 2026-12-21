const WEBHOOK_TIMEOUT_MS = 15_000;

/**
 * Sends the message and returns a line that is safe to print. The URL of
 * an incoming webhook is its credential, so no line here holds it, and
 * neither does the error text of `fetch`, which can hold the URL.
 */
export async function sendSlackWebhook({
  webhookUrl,
  secretName,
  message,
}: {
  webhookUrl: string;
  secretName: string;
  message: object;
}): Promise<{ ok: boolean; line: string }> {
  let url: URL;
  try {
    url = new URL(webhookUrl);
  } catch {
    return { ok: false, line: `${secretName} is not a valid URL.` };
  }
  if (url.protocol !== "https:") {
    return { ok: false, line: `${secretName} must use https.` };
  }
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
      redirect: "error",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return response.ok
      ? { ok: true, line: "Sent the Slack message." }
      : {
          ok: false,
          line: `Slack did not accept the message (HTTP ${response.status}).`,
        };
  } catch (error) {
    const timedOut =
      error instanceof Error && error.name === "TimeoutError"
        ? " The request timed out."
        : "";
    return {
      ok: false,
      line: `The Slack message could not be sent.${timedOut}`,
    };
  }
}

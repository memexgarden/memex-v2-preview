/** Error reports drop the message and keep `status` and `code`. */
export class AdminUpdateRequestError extends Error {
  readonly code?: string;

  constructor(
    message: string,
    readonly status: number,
    { code, ...options }: ErrorOptions & { code?: string } = {},
  ) {
    super(message, options);
    this.code = code;
  }
}

const NOT_ANSWERING = "The Memex server does not answer at the moment.";

/** For an answer that has no message of the server. */
export function describeFailedStatus({
  status,
  isRead,
  hasSession,
}: {
  status: number;
  isRead: boolean;
  hasSession: boolean;
}): string {
  if (status === 401 || status === 403) {
    return hasSession
      ? "The server did not allow this. Sign in again, then try once more."
      : "The server did not allow this.";
  }
  if (isRead && status >= 500) return `${NOT_ANSWERING} Try again later.`;
  if (canHaveSavedChange(status)) {
    return `${NOT_ANSWERING} If you made a change, check if it was saved before you try again.`;
  }
  return "The Memex server could not do this.";
}

/** A gateway sends these when it got no answer. Cloudflare uses 520 to 530. */
const canHaveSavedChange = (status: number) =>
  (status >= 502 && status <= 504) || (status >= 520 && status <= 530);

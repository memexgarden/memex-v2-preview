/**
 * Only started logins hold a provider process, so only they count against the
 * refusal limit. An unstarted login costs memory alone: past its own bound the
 * oldest is evicted, which means /authorize can never refuse a sign-in.
 */
const MAX_UNSTARTED_LOGINS = 2_000
const MAX_STARTED_LOGINS = 20

interface PendingLogin {
    ceremony?: unknown
}

export function makeRoomForUnstartedLogin<Login extends PendingLogin>(
    logins: Map<string, Login>,
): void {
    const unstarted = [...logins].filter(([, login]) => !login.ceremony)
    if (unstarted.length >= MAX_UNSTARTED_LOGINS) {
        logins.delete(unstarted[0][0])
    }
}

export function assertLoginCanStart<Login extends PendingLogin>(
    logins: Map<string, Login>,
): void {
    const started = [...logins.values()].filter((login) => login.ceremony)
    if (started.length >= MAX_STARTED_LOGINS) {
        throw new Error('Too many pending logins. Try again later.')
    }
}

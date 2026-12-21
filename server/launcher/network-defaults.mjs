import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net'

// Node tries each resolved address (IPv6 and IPv4 alternating) for only
// 250 ms before moving on. On a host without an IPv6 route, an event-loop
// stall of a few hundred milliseconds during connect fails every attempt and
// fetch rejects with ETIMEDOUT/ENETUNREACH although the IPv4 address answers.
export const AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS = 2_500

/**
 * Sets the process-wide network defaults every backend Node process needs.
 * Call it once at process startup, before the first outgoing connection.
 */
export function applyBackendNetworkDefaults() {
    setDefaultAutoSelectFamilyAttemptTimeout(
        AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS,
    )
}

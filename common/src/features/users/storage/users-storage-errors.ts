const RETRYABLE_ENTITLEMENT_RPC_CODES = new Set(['55P03', '40P01'])

export function isMissingOnboardingPathColumnError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return (
        message.includes("could not find the 'onboarding_path' column") ||
        message.includes(
            'column "onboarding_path" of relation "user_profiles" does not exist',
        )
    )
}

export function isMissingFeaturebaseSignedUpColumnError(
    error: unknown,
): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return (
        message.includes("could not find the 'featurebase_signed_up' column") ||
        message.includes(
            'column "featurebase_signed_up" of relation "user_profiles" does not exist',
        )
    )
}

export function isMissingBetaChannelColumnError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return (
        message.includes("could not find the 'beta_channel' column") ||
        message.includes(
            'column "beta_channel" of relation "user_profiles" does not exist',
        )
    )
}

export function isMissingSignupLocationMetadataColumnError(
    error: unknown,
): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return (
        message.includes("could not find the 'likely_time_zone' column") ||
        message.includes(
            'column "likely_time_zone" of relation "user_profiles" does not exist',
        ) ||
        message.includes(
            "could not find the 'likely_time_zone_source' column",
        ) ||
        message.includes(
            'column "likely_time_zone_source" of relation "user_profiles" does not exist',
        ) ||
        message.includes("could not find the 'signup_ip_address' column") ||
        message.includes(
            'column "signup_ip_address" of relation "user_profiles" does not exist',
        ) ||
        message.includes(
            "could not find the 'signup_ip_address_source' column",
        ) ||
        message.includes(
            'column "signup_ip_address_source" of relation "user_profiles" does not exist',
        )
    )
}

export function isMissingMemexHandleAvailabilityRpcError(
    error: unknown,
): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        message?: unknown
        details?: unknown
        hint?: unknown
        code?: unknown
    }
    const code = typeof errorObj.code === 'string' ? errorObj.code : null
    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return code === 'PGRST202' && message.includes('is_memex_handle_available')
}

export function isUserProfileProvisioningDelayError(error: {
    message?: string | null
}): boolean {
    return String(error.message ?? '').includes('user_profiles_id_fkey')
}

export function isRetryableEntitlementRpcError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const errorObj = error as {
        code?: unknown
        message?: unknown
        details?: unknown
        hint?: unknown
    }

    const code = typeof errorObj.code === 'string' ? errorObj.code : null
    if (code && RETRYABLE_ENTITLEMENT_RPC_CODES.has(code)) {
        return true
    }

    const message =
        `${errorObj.message ?? ''} ${errorObj.details ?? ''} ${errorObj.hint ?? ''}`.toLowerCase()

    return (
        message.includes('deadlock detected') ||
        message.includes('lock timeout') ||
        message.includes('could not obtain lock')
    )
}

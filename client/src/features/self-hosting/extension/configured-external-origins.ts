interface ConfiguredOriginProfiles {
    profiles: ReadonlyArray<{
        discovery: {
            publicOrigin: string
            appUrl: string
        }
    }>
}

let configuredExternalOrigins = new Set<string>()

export function resolveConfiguredExternalOrigins(
    store: ConfiguredOriginProfiles,
    bundledWebAppOrigin: string | undefined,
): Set<string> {
    const candidates = store.profiles.flatMap((profile) => [
        profile.discovery.publicOrigin,
        profile.discovery.appUrl,
    ])
    if (bundledWebAppOrigin?.trim()) {
        candidates.push(bundledWebAppOrigin)
    }

    const origins = new Set<string>()
    for (const candidate of candidates) {
        try {
            origins.add(new URL(candidate).origin)
        } catch {
            // Invalid profile data is rejected by schema parsing; ignore an
            // invalid optional build-time override defensively.
        }
    }
    return origins
}

export function cacheConfiguredOrigins(
    store: ConfiguredOriginProfiles,
    bundledWebAppOrigin: string | undefined,
): void {
    configuredExternalOrigins = resolveConfiguredExternalOrigins(
        store,
        bundledWebAppOrigin,
    )
}

export function hasConfiguredExternalOrigin(origin: string): boolean {
    return configuredExternalOrigins.has(origin)
}

export function isConfiguredExternalOriginSync(
    senderUrl: string | undefined,
): boolean {
    if (!senderUrl) return false
    try {
        return hasConfiguredExternalOrigin(new URL(senderUrl).origin)
    } catch {
        return false
    }
}

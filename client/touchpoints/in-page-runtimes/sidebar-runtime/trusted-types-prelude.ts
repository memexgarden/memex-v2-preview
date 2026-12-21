type TrustedTypesPolicyOptions = {
    createHTML?: (value: string) => string
    createScript?: (value: string) => string
    createScriptURL?: (value: string) => string
}

type TrustedTypesGlobal = Window & {
    trustedTypes?: {
        defaultPolicy?: unknown
        createPolicy(name: string, options: TrustedTypesPolicyOptions): unknown
    }
}

const windowWithTrustedTypes =
    typeof window === 'undefined'
        ? null
        : (window as unknown as TrustedTypesGlobal)

if (
    windowWithTrustedTypes?.trustedTypes?.createPolicy &&
    !windowWithTrustedTypes.trustedTypes.defaultPolicy
) {
    try {
        windowWithTrustedTypes.trustedTypes.createPolicy('default', {
            createHTML: (value) => value,
            createScript: (value) => value,
            createScriptURL: (value) => value,
        })
    } catch {
        // Trusted Types support is best-effort in embedded mobile pages.
    }
}

export {}

export function socialProviderAdapterRequired(capability: string): Error {
    return new Error(
        `${capability} must be supplied by the configured social-provider adapter`,
    )
}

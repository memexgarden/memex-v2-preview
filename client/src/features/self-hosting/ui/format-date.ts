export function formatDate(value: unknown): string {
    if (typeof value !== 'string' || !value) return 'Not available'
    const date = new Date(value)
    return Number.isNaN(date.getTime())
        ? value
        : new Intl.DateTimeFormat(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
          }).format(date)
}

export function operationDate(
    operation: Record<string, unknown> | null | undefined,
): string {
    return formatDate(
        operation?.completedAt ??
            operation?.failedAt ??
            operation?.startedAt ??
            null,
    )
}

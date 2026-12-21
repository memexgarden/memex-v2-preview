export type TwitterClaimDashboardNotice =
    | {
          kind: 'claimed'
          displayName: string | null
      }
    | {
          kind: 'handle-mismatch'
          expectedTwitterHandle: string
          authenticatedTwitterHandle: string | null
      }
export function normalizeTwitterClaimDashboardNotice(
    value: unknown,
): TwitterClaimDashboardNotice | null {
    if (typeof value !== 'object' || value == null) {
        return null
    }
    const parsedValue = value as Partial<TwitterClaimDashboardNotice>
    if (parsedValue.kind === 'claimed') {
        return {
            kind: 'claimed',
            displayName:
                typeof parsedValue.displayName === 'string'
                    ? parsedValue.displayName
                    : null,
        }
    }
    if (
        parsedValue.kind === 'handle-mismatch' &&
        typeof parsedValue.expectedTwitterHandle === 'string'
    ) {
        return {
            kind: 'handle-mismatch',
            expectedTwitterHandle: parsedValue.expectedTwitterHandle,
            authenticatedTwitterHandle:
                typeof parsedValue.authenticatedTwitterHandle === 'string'
                    ? parsedValue.authenticatedTwitterHandle
                    : null,
        }
    }
    return null
}

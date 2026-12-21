export function extractRootDomain(domain: string): string {
    const parts = domain.split('.').filter(Boolean)
    if (parts.length <= 2) return domain
    return parts.slice(-2).join('.')
}

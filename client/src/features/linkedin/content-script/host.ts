const LINKEDIN_HOSTNAME = 'linkedin.com'

export function isLinkedInHost(location: Pick<Location, 'hostname'>): boolean {
    const hostname = location.hostname.toLowerCase()
    return (
        hostname === LINKEDIN_HOSTNAME ||
        hostname.endsWith(`.${LINKEDIN_HOSTNAME}`)
    )
}

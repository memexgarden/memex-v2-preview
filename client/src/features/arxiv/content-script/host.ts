export const ARXIV_HOSTNAME = 'arxiv.org'

export function isArxivHost(
    location: Pick<Location, 'protocol' | 'hostname'>,
): boolean {
    return (
        location.protocol === 'https:' && location.hostname === ARXIV_HOSTNAME
    )
}

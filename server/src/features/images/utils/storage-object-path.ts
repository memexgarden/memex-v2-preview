// An object path segment must name a single path part.
// oxlint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARACTERS = /[\u0000-\u001f\u007f\\?#%]/

export function isCanonicalStorageObjectSegment(segment: string): boolean {
    return (
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        !segment.includes('/') &&
        !UNSAFE_PATH_CHARACTERS.test(segment)
    )
}

export function assertCanonicalStorageObjectPath(path: string): string {
    if (!path.split('/').every(isCanonicalStorageObjectSegment)) {
        throw new Error('Invalid storage object path')
    }
    return path
}

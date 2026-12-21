export function isDashboardRootPath(pathname?: string | null): boolean {
    return (
        pathname === '/dashboard' ||
        pathname === '/dashboard/' ||
        pathname?.startsWith('/dashboard/') === true
    )
}

export function isDashboardRootTarget(target: string): boolean {
    const pathname = target.split(/[?#]/, 1)[0]
    return isDashboardRootPath(pathname)
}

export function isForcedMobileDashboard(
    search: string,
    pathname?: string,
): boolean {
    if (pathname != null && !isDashboardRootPath(pathname)) {
        return false
    }

    return new URLSearchParams(search).get('mobilePreview') === '1'
}

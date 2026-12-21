export function usesDashboardAskShell(pathname: string): boolean {
    const path = pathname.replace(/\/+$/, '')
    return path === '/dashboard/ask' || path === '/dashboard/ai-chat'
}

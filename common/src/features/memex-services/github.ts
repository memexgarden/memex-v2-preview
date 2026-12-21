// App code builds every Memex GitHub link from this owner, so renaming the
// organisation changes it here. Static manifests, docs and workflows cannot
// import it: workflows read `github.repository_owner`, the rest are listed by
// `git grep -i "github.com/memexgarden"`.
export const MEMEX_GITHUB_OWNER = 'memexgarden'

export function memexGithubRepo(repository: string): string {
    return `${MEMEX_GITHUB_OWNER}/${repository}`
}

export function memexGithubUrl(repository: string, path = ''): string {
    return `https://github.com/${memexGithubRepo(repository)}${path}`
}

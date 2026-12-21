import type { BlogServiceInterface } from '../types'

export class BlogService implements BlogServiceInterface {
    constructor(
        private readonly deps: {
            fetch: typeof globalThis.fetch
            deploymentHookUrl?: string
        },
    ) {}

    async triggerDeployment(): ReturnType<
        BlogServiceInterface['triggerDeployment']
    > {
        if (!this.deps.deploymentHookUrl) {
            return { configured: false }
        }

        const response = await this.deps.fetch(this.deps.deploymentHookUrl, {
            method: 'POST',
        })

        if (!response.ok) {
            return {
                configured: true,
                ok: false,
                errorBody: await response.text(),
            }
        }

        return { configured: true, ok: true }
    }
}

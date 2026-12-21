import type { BlogPost } from '@app/common/features/blog/types'
import type { BlogServiceInterface } from '../types'

export interface BlogLogicDependencies {
    storage: {
        blog: {
            upsertBlogPost(post: BlogPost): Promise<unknown>
        }
    }
    services: {
        blog: BlogServiceInterface
    }
}

export class BlogLogic {
    constructor(private readonly deps: BlogLogicDependencies) {}

    async publishArticles(articles: BlogPost[]): Promise<void> {
        for (const article of articles) {
            if (!article.slug || !article.title) {
                console.warn(
                    'Skipping article missing slug or title:',
                    article.id,
                )
                continue
            }

            await this.deps.storage.blog.upsertBlogPost({
                ...article,
                published_at: article.created_at,
            })
        }

        const deployment = await this.deps.services.blog.triggerDeployment()
        if (!deployment.configured) {
            console.warn('CLOUDFLARE_DEPLOY_HOOK not configured')
            return
        }

        console.warn('Triggering Cloudflare deployment...')
        if (!deployment.ok) {
            console.error(
                'Failed to trigger Cloudflare deployment:',
                deployment.errorBody,
            )
            return
        }

        console.warn('Cloudflare deployment triggered successfully')
    }
}

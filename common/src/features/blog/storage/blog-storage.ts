import type { CommonStorageModuleDeps } from '@app/common/storage/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import { getNowIso } from '@app/common/storage/database-helpers'
import type { BlogPost } from '../types'

const toCommonJson = (value: unknown): CommonJson => value as CommonJson

export class BlogStorage {
    constructor(private readonly deps: CommonStorageModuleDeps) {}

    async upsertBlogPost(blogPost: BlogPost) {
        const now = getNowIso()

        const { error } = await this.deps.storage.from('blog_posts').upsert({
            id: blogPost.slug,
            slug: blogPost.slug,
            title: blogPost.title,
            content: blogPost.content_markdown || blogPost.content_html,
            published_at: blogPost.published_at || now,
            updated_at: now,
            data: toCommonJson(blogPost),
        })

        if (error) {
            throw error
        }
    }
}

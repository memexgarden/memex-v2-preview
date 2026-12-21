import { BlogPost } from '@app/common/features/blog/types'
import type { CommonDataClient } from '@app/common/storage/database-client-types'

export type { BlogPost }

export class BlogStorage {
    constructor(private db: CommonDataClient) {}

    async getPost(slug: string): Promise<BlogPost | null> {
        const { data, error } = await this.db
            .from('blog_posts')
            .select('data')
            .eq('slug', slug)
            .maybeSingle()
        if (error) {
            throw new Error(error.message, { cause: error })
        }
        if (!data) {
            return null
        }
        return data.data as unknown as BlogPost
    }

    async getAllPosts(): Promise<BlogPost[]> {
        const { data, error } = await this.db
            .from('blog_posts')
            .select('data')
            .order('published_at', { ascending: false })
        if (error) {
            throw new Error(error.message, { cause: error })
        }
        return data.map((row) => row.data as unknown as BlogPost)
    }
}

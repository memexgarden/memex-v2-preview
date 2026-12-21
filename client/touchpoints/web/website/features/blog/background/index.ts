import type { BlogPost, BlogStorage } from '../storage'

export interface BlogBackgroundRemoteInterface {
    getPost(slug: string): Promise<BlogPost | null>
}

export class BlogBackground implements BlogBackgroundRemoteInterface {
    constructor(private readonly storage: BlogStorage) {}

    getPost(slug: string): Promise<BlogPost | null> {
        return this.storage.getPost(slug)
    }
}

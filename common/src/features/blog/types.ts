export interface BlogPost {
    id: string
    slug: string
    title: string
    content_markdown: string
    content_html: string
    meta_description?: string
    created_at: string
    image_url?: string
    tags?: string[]
    published_at?: string
    updated_at?: string
    author?: string
}

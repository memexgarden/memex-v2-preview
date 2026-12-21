import type { BlogPost } from '@app/common/features/blog/types'
import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'

interface OutrankWebhookPayload {
    event_type: 'publish_articles'
    timestamp: string
    data: {
        articles: BlogPost[]
    }
}

export async function onBlogWebhook(
    payload: OutrankWebhookPayload,
    deps: WrapperDeps,
): Promise<Response> {
    const { request } = deps
    const authHeader = request.headers.get('authorization')
    const expectedKey = deps.blogWebhookWorkflow.key

    if (
        !authHeader ||
        !authHeader.startsWith('Bearer ') ||
        authHeader.split(' ')[1] !== expectedKey
    ) {
        console.warn('Unauthorized webhook attempt')
        return new Response('Unauthorized', {
            status: 401,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
    }

    if (payload.event_type !== 'publish_articles') {
        return new Response(`Unsupported event type: ${payload.event_type}`, {
            status: 400,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
    }

    const { articles } = payload.data
    if (!articles || !Array.isArray(articles) || articles.length === 0) {
        return new Response('No articles found in payload', {
            status: 400,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
    }

    try {
        await deps.blogWebhookWorkflow.logic.publishArticles(articles)

        return new Response('Blog posts processed successfully', {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
    } catch (error) {
        console.error('Error processing blog posts:', error)
        return new Response('Internal Server Error', {
            status: 500,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
    }
}

export const onBlogWebhookOptions: WrapperOptions = {}

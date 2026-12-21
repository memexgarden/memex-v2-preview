import { cn } from '@/features/core/ui/coss/lib/utils'
import { MessagePanel } from '@/features/core/ui/registry/message-panel/message-panel'

import type { FC } from 'react'
import { useParams } from 'react-router-dom'
import { SEOMeta } from '../../page-head/ui/seo'
import { createBreadcrumbSchema } from '../../../utils/seo-schemas'
import type { BlogPost } from '../storage'
import type { BlogBackgroundRemoteInterface } from '../background'
import { getWebsiteUrl, SHARED_OG_IMAGE_URLS } from '../../../site-config'
import { useLogic } from '@/features/core/logic/use-logic'
import { BlogPostPageLogic } from './logic'
export const BlogPostPage: FC<{
    background: BlogBackgroundRemoteInterface
    errorHandling: ConstructorParameters<
        typeof BlogPostPageLogic
    >[0]['errorHandling']
    post?: BlogPost
}> = ({ background, errorHandling, post: propPost }) => {
    const { slug } = useParams<{
        slug: string
    }>()
    const websiteInputs1: ConstructorParameters<
        typeof BlogPostPageLogic
    >[0]['initialInputs'] = { background, slug, post: propPost }
    const {
        logic: websiteLogic1,
        state: { post, loadState, loadError },
    } = useLogic({
        LogicClass: BlogPostPageLogic,
        deps: { errorHandling },
        inputs: websiteInputs1,
    })
    if (loadState === 'pristine' || loadState === 'running') {
        return (
            <div
                className={cn(
                    'flex justify-center items-center h-screen',
                    undefined,
                )}
            >
                Loading...
            </div>
        )
    }
    if (loadError) {
        return (
            <div
                role="alert"
                className="flex justify-center items-center h-screen"
            >
                <MessagePanel title={loadError} />
            </div>
        )
    }
    if (!post) {
        return (
            <div
                className={cn(
                    'flex justify-center items-center h-screen',
                    undefined,
                )}
            >
                Post not found
            </div>
        )
    }
    const canonicalUrl = getWebsiteUrl(`/blog/${post.slug}`)
    const publishedAt = post.published_at || post.updated_at || undefined
    const articleStructuredData = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: post.title,
        description: post.meta_description,
        datePublished: publishedAt,
        dateModified: post.updated_at || publishedAt,
        image: post.image_url || SHARED_OG_IMAGE_URLS.content,
        mainEntityOfPage: canonicalUrl,
        author: post.author
            ? {
                  '@type': 'Person',
                  name: post.author,
              }
            : undefined,
    }
    return (
        <div
            className={cn(
                'bg-background text-foreground min-h-screen',
                undefined,
            )}
        >
            <SEOMeta
                title={post.title}
                description={post.meta_description}
                canonicalUrl={canonicalUrl}
                ogImage={post.image_url || SHARED_OG_IMAGE_URLS.content}
                structuredData={[
                    articleStructuredData,
                    createBreadcrumbSchema([
                        { name: 'Home', path: '/' },
                        { name: post.title, path: `/blog/${post.slug}` },
                    ]),
                ]}
            />
            <section className={cn('p-8 text-center', undefined)}>
                <div className={cn('max-w-225 mx-auto', undefined)}>
                    <h1 className={cn('mb-6', undefined)}>{post.title}</h1>
                    <div
                        className={cn(
                            'flex justify-center gap-6 text-muted-foreground',
                            undefined,
                        )}
                    >
                        {post.author && <span>By {post.author}</span>}
                        <span>
                            {post.published_at &&
                                new Date(
                                    post.published_at,
                                ).toLocaleDateString()}
                        </span>
                    </div>
                </div>
            </section>
            <section className={cn('p-8', undefined)}>
                <div
                    dangerouslySetInnerHTML={{ __html: post.content_html }}
                    className={cn(
                        'max-w-200 mx-auto text-muted-foreground',
                        undefined,
                    )}
                />
            </section>
        </div>
    )
}

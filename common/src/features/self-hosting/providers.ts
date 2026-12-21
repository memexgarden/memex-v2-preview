import { z } from 'zod'

export const memexSocialOperationSchema = z.enum([
    'youtube-transcript',
    'youtube-video',
    'youtube-audio',
    'youtube-channel',
    'youtube-channel-search',
    'youtube-channel-videos',
    'substack-publication-search',
    'x-post',
    'x-profile',
    'x-authenticated-profile',
    'instagram-post',
    'instagram-profile',
    'tiktok-post',
    'rumble-video',
    'rumble-channel',
    'facebook-post',
    'linkedin-post',
    'linkedin-company',
    'linkedin-profile',
    'reddit-post',
    'reddit-comments',
    'reddit-subreddit',
    'web-json',
])

export type MemexSocialOperation = z.infer<typeof memexSocialOperationSchema>

export const memexSocialProviderModeSchema = z.enum([
    'memex',
    'socialcrawl',
    'disabled',
])

export type MemexSocialProviderMode = z.infer<
    typeof memexSocialProviderModeSchema
>

export const memexSocialProviderCapabilitiesSchema = z.object({
    mode: memexSocialProviderModeSchema,
    operations: z.array(memexSocialOperationSchema),
    configured: z.boolean(),
})

export type MemexSocialProviderCapabilities = z.infer<
    typeof memexSocialProviderCapabilitiesSchema
>

export const memexSocialProviderErrorSchema = z.object({
    error: z.literal('memex_social_provider_error'),
    code: z.enum([
        'not_configured',
        'unsupported_operation',
        'authentication_failed',
        'rate_limited',
        'not_found',
        'provider_unavailable',
        'invalid_response',
    ]),
    message: z.string().min(1),
    retryAfterSeconds: z.number().int().positive().optional(),
})

export type MemexSocialProviderError = z.infer<
    typeof memexSocialProviderErrorSchema
>

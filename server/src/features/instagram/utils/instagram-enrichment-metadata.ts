import type { SaveContentInput } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    InstagramContentEntity,
    InstagramProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import { decodeUrl } from '@app/common/utils/url-encoding'
import { parseInstagramContentUrl } from '@app/common/utils/url-utils/instagram-url'
import type { RecoverableEnrichContentOutput } from '../../../functions/utils/deferred-enrichment'

export function resolveLegacyInstagramPost(params: {
    externalId: string | null
}):
    | {
          sourceUrl: string
          shortcode: string
          kind: 'post' | 'reel'
      }
    | undefined {
    const externalId = params.externalId?.trim()
    if (!externalId || !externalId.includes('instagram.com--')) {
        return undefined
    }

    const decodedUrl = decodeUrl(externalId)
    const sourceUrl = /^https?:\/\//i.test(decodedUrl)
        ? decodedUrl
        : `https://${decodedUrl}`
    const parsed = parseInstagramContentUrl(sourceUrl)
    if (parsed?.type !== 'post') {
        return undefined
    }

    return {
        sourceUrl,
        shortcode: parsed.shortcode,
        kind: parsed.kind,
    }
}

export function toInstagramMetadata(
    metadata: unknown,
): Partial<InstagramContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }
    return metadata as Partial<InstagramContentEntity>
}

export function toInstagramProfileMetadata(
    metadata: unknown,
): Partial<InstagramProfileContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }
    return metadata as Partial<InstagramProfileContentEntity>
}

export function buildInstagramOutput(params: {
    rowId: string
    metadata: Partial<InstagramContentEntity | InstagramProfileContentEntity>
    type: 'instagram' | 'instagramProfile'
    updated: boolean
    success?: boolean
    message?: string
    includeEntity?: boolean
    recoverableError?: RecoverableEnrichContentOutput['recoverableError']
}): RecoverableEnrichContentOutput {
    return {
        success: params.success ?? true,
        updated: params.updated,
        message: params.message,
        ...(params.recoverableError
            ? { recoverableError: params.recoverableError }
            : {}),
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      id: params.rowId,
                      type: params.type,
                  } as InstagramContentEntity | InstagramProfileContentEntity,
              }
            : {}),
    }
}

export function buildInstagramProfileSaveInput({
    metadata,
    authorHandle,
    avatarAssetPath,
}: {
    metadata: Partial<InstagramContentEntity>
    authorHandle: string
    avatarAssetPath: string
}): SaveContentInput {
    return {
        data: {
            type: 'instagramProfile',
            external_id: authorHandle,
            author_handle: authorHandle,
            author_name: metadata.author_name ?? authorHandle,
            ...(metadata.author_id ? { author_id: metadata.author_id } : {}),
            ...(metadata.author_profile_picture_url
                ? {
                      media: [
                          {
                              type: 'avatar',
                              asset_id: avatarAssetPath,
                              original_url: metadata.author_profile_picture_url,
                          },
                      ],
                  }
                : {}),
        },
        skipUserLibrary: true,
        skipBilling: true,
    }
}

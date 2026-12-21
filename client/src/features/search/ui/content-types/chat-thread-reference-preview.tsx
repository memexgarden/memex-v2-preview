import { ExtUIContextType } from '@/ui-scripts/types'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import { cn } from '@/features/core/ui/coss/lib/utils'
import Icon from '@/features/icons/icon'
import { getGlobalImageAssetPath, getPublicAssetUrl } from '@/utils/image-url'
import { useResolvedImageCandidateWithBgModules } from '@/ui-scripts/ui-capabilities'
export const ChatThreadReferencePreview = ({
    contentId,
    bgModules,
    runtimeConfig,
}: {
    contentId?: string
    bgModules?: ExtUIContextType['bgModules']
    runtimeConfig: RuntimeConfig
}) => {
    const previewImageUrl = contentId
        ? getPublicAssetUrl(
              {
                  path: getGlobalImageAssetPath(contentId),
              },
              runtimeConfig,
          )
        : undefined
    const { resolvedSrc, status } = useResolvedImageCandidateWithBgModules(
        previewImageUrl,
        bgModules,
        {
            enabled: true,
            profile: 'thumbnail',
        },
    )
    return (
        <div
            data-testid="chat-thread-reference-preview"
            className={cn(
                'f3-ThumbnailContainer overflow-hidden relative',
                'bg-background',
                undefined,
                cn(
                    'w-full aspect-video block bg-card',
                    cn('flex items-center justify-center bg-muted', undefined),
                ),
            )}
        >
            <div
                className={cn(
                    'absolute inset-0 flex items-center justify-center',
                )}
            >
                <Icon icon="memexLogoSolid" size="32px" />
            </div>
            {status === 'ready' && resolvedSrc && (
                <img
                    src={resolvedSrc}
                    decoding="async"
                    loading="lazy"
                    alt=""
                    onError={(
                        event: React.SyntheticEvent<HTMLImageElement>,
                    ) => {
                        event.currentTarget.style.display = 'none'
                    }}
                    className={cn(
                        'w-full h-full block object-contain',
                        cn(
                            'w-full h-full object-cover',
                            cn('absolute inset-0', undefined),
                        ),
                    )}
                />
            )}
        </div>
    )
}

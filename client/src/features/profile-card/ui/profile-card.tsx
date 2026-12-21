import { Button } from '@/features/core/ui/coss/button'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Avatar } from '../../../../../client/src/features/core/ui/components/user-profile-identity'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import type { ComponentType, ReactNode } from 'react'
import type { IconSource } from '@/features/icons/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import { buildProfileCardSocialRows, parseProfileSocialHandle } from '../utils'
const PROFILE_BIO_PREVIEW_LENGTH = 200
const PROFILE_BIO_URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>()]+/gi
const TRAILING_URL_PUNCTUATION_PATTERN = /[.,!?;:)\]]+$/
export interface ProfileCardProps {
    profile: PublicUserProfile | null
    SourceIcon: ComponentType<{ icon: IconSource; size: string }>
    userId?: string | null
    avatarSrc?: string
    fallbackName?: string | null
    isLoading?: boolean
}
export const ProfileCard = ({
    profile,
    SourceIcon,
    userId,
    avatarSrc,
    fallbackName,
    isLoading = false,
}: ProfileCardProps) => {
    const isProfileLoading = isLoading && profile == null
    const displayName =
        profile?.name?.trim() || fallbackName?.trim() || 'Anonymous User'
    const displayBio = profile?.bio?.trim() || null
    const displayBioPreview = displayBio
        ? buildProfileBioPreview(displayBio)
        : null
    const displayMemexHandle = profile?.socials.memex
        ? buildDisplayMemexHandle(profile.socials.memex)
        : null
    const isBioExpandable =
        displayBio !== null && displayBioPreview !== displayBio
    const socialRows = profile ? buildProfileCardSocialRows(profile) : []
    return (
        <Card
            data-testid="profile-card"
            className={cn('w-80 max-w-full', undefined)}
        >
            <CardPanel>
                <div className="flex flex-col gap-4">
                    <div className={cn('flex gap-3 items-center', undefined)}>
                        <Avatar
                            name={displayName}
                            avatarSrc={avatarSrc}
                            fallback=""
                        />
                        <div
                            className={cn(
                                'flex-1 min-w-0 flex flex-col gap-0.5',
                                undefined,
                            )}
                        >
                            {isProfileLoading ? (
                                <>
                                    <Skeleton
                                        className={cn(
                                            'w-38 max-w-full h-4.5',
                                            undefined,
                                        )}
                                    />
                                    <Skeleton
                                        className={cn(
                                            'w-25 max-w-full h-3.5',
                                            undefined,
                                        )}
                                    />
                                </>
                            ) : (
                                <>
                                    <div className={cn('min-w-0', undefined)}>
                                        <span
                                            className={cn(
                                                'box-content block min-w-0 truncate text-foreground text-base font-semibold',
                                                undefined,
                                            )}
                                        >
                                            {displayName}
                                        </span>
                                    </div>
                                    {displayMemexHandle ? (
                                        <div
                                            className={cn('min-w-0', undefined)}
                                        >
                                            <span
                                                data-testid="profile-memex-handle"
                                                className={cn(
                                                    'box-content block min-w-0 truncate text-sm',
                                                    undefined,
                                                )}
                                            >
                                                {displayMemexHandle}
                                            </span>
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </div>
                    </div>
                    {isProfileLoading ? (
                        <div
                            data-testid="profile-bio-loading"
                            className={cn('flex flex-col gap-1', undefined)}
                        >
                            <Skeleton
                                className={cn('w-full h-3.5', undefined)}
                            />
                            <Skeleton
                                className={cn('w-11/12 h-3.5', undefined)}
                            />
                            <Skeleton
                                className={cn('w-3/4 h-3.5', undefined)}
                            />
                        </div>
                    ) : (
                        <>
                            {displayBio && displayBioPreview ? (
                                <div className={cn('min-w-0', undefined)}>
                                    <span
                                        data-testid="profile-bio"
                                        className={cn(
                                            'box-content block text-muted-foreground text-sm',
                                            isBioExpandable &&
                                                'group cursor-default',
                                            undefined,
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                'whitespace-pre-wrap',
                                                isBioExpandable &&
                                                    'group-hover:hidden',
                                                undefined,
                                            )}
                                        >
                                            <LinkifiedProfileBioText
                                                text={displayBioPreview}
                                            />
                                        </span>
                                        {isBioExpandable ? (
                                            <span
                                                className={cn(
                                                    'hidden group-hover:block whitespace-pre-wrap',
                                                    undefined,
                                                )}
                                            >
                                                <LinkifiedProfileBioText
                                                    text={displayBio}
                                                />
                                            </span>
                                        ) : null}
                                    </span>
                                </div>
                            ) : null}
                            {socialRows.length > 0 ? (
                                <div
                                    className={cn(
                                        'flex flex-col gap-1',
                                        undefined,
                                    )}
                                >
                                    {socialRows.map((row, index) => (
                                        <Button
                                            variant="link"
                                            render={
                                                <a
                                                    href={row.href}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    aria-label={row.handle}
                                                />
                                            }
                                            key={row.key}
                                            className={cn(
                                                'min-w-0 flex justify-start gap-2 items-center',
                                                undefined,
                                            )}
                                        >
                                            <SourceIcon
                                                icon={row.icon}
                                                size="16px"
                                            />
                                            <span
                                                className={cn(
                                                    'box-content inline min-w-0 truncate text-sm',
                                                    undefined,
                                                )}
                                            >
                                                {row.handle}
                                            </span>
                                        </Button>
                                    ))}
                                </div>
                            ) : null}
                        </>
                    )}
                </div>
            </CardPanel>
        </Card>
    )
}
export function LinkifiedProfileBioText({ text }: { text: string }) {
    const parts: ReactNode[] = []
    let lastIndex = 0
    for (const match of text.matchAll(PROFILE_BIO_URL_PATTERN)) {
        const rawUrl = match[0]
        const index = match.index ?? 0
        const trailingPunctuation = rawUrl.match(
            TRAILING_URL_PUNCTUATION_PATTERN,
        )?.[0]
        const url = trailingPunctuation
            ? rawUrl.slice(0, -trailingPunctuation.length)
            : rawUrl
        const href = url.startsWith('www.') ? `https://${url}` : url
        if (index > lastIndex) {
            parts.push(text.slice(lastIndex, index))
        }
        parts.push(
            <Button
                variant="link"
                size="xs"
                render={
                    <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={url}
                    />
                }
                key={`${index}-${url}`}
                className="inline h-auto p-0 align-baseline whitespace-normal"
            >
                {url}
            </Button>,
        )
        if (trailingPunctuation) {
            parts.push(trailingPunctuation)
        }
        lastIndex = index + rawUrl.length
    }
    if (lastIndex < text.length) {
        parts.push(text.slice(lastIndex))
    }
    return <>{parts}</>
}
function buildProfileBioPreview(bio: string): string {
    if (bio.length <= PROFILE_BIO_PREVIEW_LENGTH) {
        return bio
    }
    return `${bio.slice(0, PROFILE_BIO_PREVIEW_LENGTH).trimEnd()}...`
}
function buildDisplayMemexHandle(value: string): string | null {
    const handle = parseProfileSocialHandle({
        value,
        platform: 'memex',
    })
    return handle ? `@${handle}` : null
}

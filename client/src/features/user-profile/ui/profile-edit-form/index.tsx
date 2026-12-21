import { Spinner } from '@/features/core/ui/coss/spinner'
import { Avatar } from '@/features/core/ui/components/user-profile-identity'
import Icon from '@/features/icons/icon'
import { SourceIcon } from '@/features/icons/source-icon'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { Input } from '@/features/core/ui/coss/input'
import { Alert } from '@/features/core/ui/coss/alert'
import { Button } from '@/features/core/ui/coss/button'

import { Textarea } from '@/features/core/ui/coss/textarea'
import { Accordion } from '@/features/core/ui/coss/accordion'
import { AccordionItem } from '@/features/core/ui/coss/accordion'
import { AccordionTrigger } from '@/features/core/ui/coss/accordion'
import { AccordionPanel } from '@/features/core/ui/coss/accordion'

import type { ChangeEvent, RefObject, SyntheticEvent } from 'react'

import type { IconSource } from '@/features/icons/types'

import type { TaskState } from '@app/common/features/core/logic/logic'
import type { UserProfileSocialLinks } from '@app/common/features/users/types'
import {
    MemexHandleField,
    type MemexHandleValidationResult,
} from '@/features/user-profile/ui/memex-handle-field'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    CameraIcon,
    ChevronDownIcon,
    GlobeIcon,
    ImageIcon,
    LinkIcon,
    PlusIcon,
    Trash2Icon,
} from '@/features/icons'

const PROFILE_SOCIAL_LINK_FIELDS = [
    {
        key: 'youtube',
        label: 'YouTube',
        placeholder: 'https://youtube.com/@username',
        icon: 'youtubeLogo',
        originalImage: true,
    },
    {
        key: 'substack',
        label: 'Substack',
        placeholder: 'https://example.substack.com',
        icon: 'substackLogo',
        originalImage: true,
    },
    {
        key: 'website',
        label: 'Own Website',
        placeholder: 'https://example.com',
        icon: GlobeIcon,
        originalImage: false,
    },
    {
        key: 'reddit',
        label: 'Reddit',
        placeholder: 'https://reddit.com/user/username',
        icon: 'reddit',
        originalImage: true,
    },
    {
        key: 'tiktok',
        label: 'TikTok',
        placeholder: 'https://tiktok.com/@username',
        icon: 'tiktokLogo',
        originalImage: true,
    },
    {
        key: 'instagram',
        label: 'Instagram',
        placeholder: 'https://instagram.com/username',
        icon: 'instagramLogo',
        originalImage: true,
    },
    {
        key: 'facebook',
        label: 'Facebook',
        placeholder: 'https://facebook.com/username',
        icon: 'facebook',
        originalImage: true,
    },
] as const satisfies ReadonlyArray<{
    key: EditableSocialLinkKey
    label: string
    placeholder: string
    icon: IconSource
    originalImage: boolean
}>

export type EditableSocialLinkKey =
    | 'website'
    | 'facebook'
    | 'reddit'
    | 'tiktok'
    | 'instagram'
    | 'substack'
    | 'youtube'

export interface UserProfileEditFormProps {
    variant?: 'default' | 'publicOverlay'
    userDisplayName: string
    userInitials: string
    avatarSrc?: string | null
    bannerSrc?: string | null
    email?: string | null
    showEmail: boolean
    hideMemexHandleUntilDisplayName?: boolean
    displayName: string
    bio: string
    memexHandle: string
    twitterHandle: string
    socialLinks: UserProfileSocialLinks
    savedOtherSocialLinkCount: number
    profileEditError: string | null
    isLifetimePlan: boolean
    currentUserId?: string | null
    currentMemexHandle?: string | null
    checkMemexHandleAvailability?: (params: {
        handle: string
        currentUserId?: string | null
    }) => Promise<boolean>
    uploadUserAvatarState: TaskState
    uploadUserBannerState?: TaskState
    fetchXProfileState: TaskState
    unlinkXProfileState: TaskState
    avatarFileInputRef: RefObject<HTMLInputElement | null>
    bannerFileInputRef?: RefObject<HTMLInputElement | null>
    defaultSocialLinksOpen?: boolean
    onAvatarClick: () => void
    onBannerClick?: () => void
    onAvatarFileChange: (event: ChangeEvent<HTMLInputElement>) => void
    onBannerFileChange?: (event: ChangeEvent<HTMLInputElement>) => void
    onDisplayNameChange: (displayName: string) => void
    onBioChange: (bio: string) => void
    onMemexHandleChange: (memexHandle: string) => void
    onMemexHandleValidationChange?: (
        result: MemexHandleValidationResult,
    ) => void
    onSocialLinkChange: (key: EditableSocialLinkKey, value: string) => void
    onOtherSocialLinkChange: (index: number, value: string) => void
    onAddOtherSocialLink: () => void
    onRemoveOtherSocialLink: (index: number) => void
    onFetchProfileFromX: () => void
    onUnlinkProfileFromX: () => void
    onLifetimeHandleUpgrade: () => void
}

function hideBrokenAvatar(event: SyntheticEvent<HTMLImageElement>) {
    event.currentTarget.hidden = true
}

function showLoadedAvatar(event: SyntheticEvent<HTMLImageElement>) {
    event.currentTarget.hidden = false
}

export function UserProfileEditForm(props: UserProfileEditFormProps) {
    const { avatarFileInputRef, bannerFileInputRef } = props

    const isPublicOverlay = props.variant === 'publicOverlay'
    const showMemexHandleField =
        !props.hideMemexHandleUntilDisplayName ||
        props.displayName.trim().length > 0
    const uploadUserBannerState = props.uploadUserBannerState ?? 'pristine'
    const showBannerUpload =
        bannerFileInputRef != null &&
        props.onBannerClick != null &&
        props.onBannerFileChange != null

    return (
        <div
            data-profile-edit-variant={props.variant ?? 'default'}
            className={cn(
                'grid items-start w-full gap-6 max-sm:grid-cols-1',
                isPublicOverlay
                    ? 'grid-cols-1'
                    : 'grid-cols-1 sm:grid-cols-5 max-w-xl',
            )}
        >
            {showBannerUpload ? (
                <>
                    <Button
                        type="button"
                        aria-label="Change profile banner"
                        onClick={props.onBannerClick}
                        className={'h-auto col-span-full w-full'}
                    >
                        {
                            <>
                                <div className="relative h-32 w-full overflow-hidden bg-muted">
                                    <span aria-hidden="true">
                                        {isPublicOverlay ? (
                                            <CameraIcon
                                                size={
                                                    isPublicOverlay
                                                        ? '28px'
                                                        : '24px'
                                                }
                                                className="shrink-0"
                                            />
                                        ) : (
                                            <ImageIcon
                                                size={
                                                    isPublicOverlay
                                                        ? '28px'
                                                        : '24px'
                                                }
                                                className="shrink-0"
                                            />
                                        )}
                                    </span>
                                    {props.bannerSrc ? (
                                        <img
                                            className="absolute inset-0 size-full object-cover"
                                            src={props.bannerSrc}
                                            alt=""
                                            onLoad={showLoadedAvatar}
                                            onError={hideBrokenAvatar}
                                        />
                                    ) : null}
                                    <span>
                                        <span>
                                            {uploadUserBannerState ===
                                            'running' ? (
                                                <Spinner />
                                            ) : (
                                                <CameraIcon
                                                    size="20px"
                                                    className="shrink-0"
                                                />
                                            )}
                                        </span>
                                    </span>
                                </div>
                            </>
                        }
                    </Button>
                    <input
                        ref={bannerFileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={props.onBannerFileChange}
                        className={'hidden'}
                    />
                </>
            ) : null}
            <div
                className={cn(
                    'relative flex',
                    isPublicOverlay
                        ? 'col-span-full -mt-12 pl-6'
                        : 'justify-center sm:col-span-1',
                )}
            >
                <Button
                    type="button"
                    aria-label="Change profile picture"
                    onClick={props.onAvatarClick}
                    className={'h-auto w-auto'}
                >
                    {
                        <>
                            <div className="relative">
                                <Avatar
                                    name={props.userDisplayName}
                                    avatarSrc={props.avatarSrc ?? undefined}
                                    fallback={props.userInitials}
                                />
                                <span>
                                    <span>
                                        {props.uploadUserAvatarState ===
                                        'running' ? (
                                            <Spinner />
                                        ) : (
                                            <CameraIcon
                                                size="20px"
                                                className="shrink-0"
                                            />
                                        )}
                                    </span>
                                </span>
                            </div>
                        </>
                    }
                </Button>
                <input
                    ref={avatarFileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={props.onAvatarFileChange}
                    className={'hidden'}
                />
            </div>
            <div
                data-profile-edit-section="true"
                className={cn(
                    'flex flex-col gap-2 min-w-0',
                    isPublicOverlay ? 'col-span-full' : 'sm:col-span-4',
                )}
            >
                <div className={'flex flex-col gap-1 min-w-0'}>
                    <Input
                        aria-label={'Display Name'}
                        onChange={(event) => {
                            event.stopPropagation()
                            ;((event) =>
                                props.onDisplayNameChange(event.target.value))(
                                event,
                            )
                        }}
                        id="profile-display-name"
                        value={props.displayName}
                        placeholder="Anonymous User"
                        onKeyDown={(event) => {
                            event.stopPropagation()
                            event.nativeEvent.stopImmediatePropagation()
                        }}
                        onKeyUp={(event) => {
                            event.stopPropagation()
                            event.nativeEvent.stopImmediatePropagation()
                        }}
                        onKeyPress={(event) => {
                            event.stopPropagation()
                            event.nativeEvent.stopImmediatePropagation()
                        }}
                        onClick={(event) => {
                            event.stopPropagation()
                        }}
                        data-memex-text-field="true"
                        data-memex-text-field-input="true"
                    />
                </div>
                {props.showEmail ? (
                    <div className={'flex flex-col gap-1 min-w-0'}>
                        <LazyTooltip
                            render={<span className="inline-flex" />}
                            side={'top'}
                            content={
                                'Reach out to support to change your Email'
                            }
                        >
                            <Input
                                aria-label={'Email address'}
                                id="profile-email"
                                value={props.email ?? ''}
                                disabled
                                onKeyDown={(event) => {
                                    event.stopPropagation()
                                    event.nativeEvent.stopImmediatePropagation()
                                }}
                                onKeyUp={(event) => {
                                    event.stopPropagation()
                                    event.nativeEvent.stopImmediatePropagation()
                                }}
                                onKeyPress={(event) => {
                                    event.stopPropagation()
                                    event.nativeEvent.stopImmediatePropagation()
                                }}
                                onClick={(event) => {
                                    event.stopPropagation()
                                }}
                                onChange={(event) => {
                                    event.stopPropagation()
                                }}
                                data-memex-text-field="true"
                                data-memex-text-field-input="true"
                            />
                        </LazyTooltip>
                    </div>
                ) : null}
                {props.profileEditError && (
                    <Alert variant="error" className="col-span-full">
                        {props.profileEditError}
                    </Alert>
                )}
            </div>
            {showMemexHandleField ? (
                <div
                    data-profile-edit-section="true"
                    className={'flex flex-col gap-1 min-w-0 col-span-full'}
                >
                    <MemexHandleField
                        id="profile-memex-handle"
                        value={props.memexHandle}
                        isLifetimePlan={props.isLifetimePlan}
                        currentUserId={props.currentUserId}
                        currentMemexHandle={props.currentMemexHandle}
                        checkAvailability={props.checkMemexHandleAvailability}
                        onChange={props.onMemexHandleChange}
                        onValidationChange={props.onMemexHandleValidationChange}
                        onLifetimeHandleUpgrade={props.onLifetimeHandleUpgrade}
                    />
                </div>
            ) : null}
            <div
                data-profile-edit-section="true"
                className={'flex flex-col gap-1 min-w-0 col-span-full'}
            >
                {!isPublicOverlay ? (
                    <div className={'flex items-center justify-between gap-2'}>
                        <span id="profile-bio-label">Bio</span>
                        <Button
                            variant="outline"
                            size="xs"
                            disabled={props.fetchXProfileState === 'running'}
                            onClick={props.onFetchProfileFromX}
                            className={'flex-none'}
                        >
                            <Icon icon={'xLogo'} size="16px" />
                            {props.fetchXProfileState === 'running'
                                ? 'Fetching...'
                                : 'Fetch from'}
                        </Button>
                    </div>
                ) : null}
                <Textarea
                    onChange={(event) => {
                        event.stopPropagation()
                        ;((event) => props.onBioChange(event.target.value))(
                            event,
                        )
                    }}
                    id="profile-bio"
                    aria-label="Bio"
                    value={props.bio}
                    placeholder="Bio"
                    rows={4}
                    className={'min-h-24'}
                    onKeyDown={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onKeyUp={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onKeyPress={(event) => {
                        event.stopPropagation()
                        event.nativeEvent.stopImmediatePropagation()
                    }}
                    onClick={(event) => {
                        event.stopPropagation()
                    }}
                    data-memex-text-area="true"
                    data-memex-text-area-input="true"
                />
            </div>
            <Accordion
                data-profile-edit-section="true"
                defaultValue={
                    props.defaultSocialLinksOpen ? ['social-links'] : []
                }
                className={'col-span-full'}
            >
                <AccordionItem value="social-links">
                    <div>
                        <AccordionTrigger>
                            <span
                                className={'inline-flex items-baseline gap-2'}
                            >
                                Social Link Tree
                                {!isPublicOverlay ? (
                                    <span>Social Links</span>
                                ) : null}
                            </span>
                            <ChevronDownIcon size="14px" className="shrink-0" />
                        </AccordionTrigger>
                    </div>
                    <AccordionPanel>
                        <div className={'flex flex-col gap-2 mt-2'}>
                            <div className={'flex gap-2 items-center'}>
                                <span className="w-7 shrink-0 flex justify-center">
                                    <Icon
                                        icon="xLogo"
                                        size="24px"
                                        originalImage
                                    />
                                </span>
                                <div
                                    className={
                                        'flex flex-1 flex-col gap-1 min-w-0'
                                    }
                                >
                                    {props.twitterHandle ? (
                                        <div
                                            className={
                                                'flex gap-2 items-center'
                                            }
                                        >
                                            <Input
                                                className="min-w-0 flex-1"
                                                aria-label={'X.com'}
                                                id="profile-x-com"
                                                value={props.twitterHandle}
                                                placeholder="@username"
                                                disabled
                                                onKeyDown={(event) => {
                                                    event.stopPropagation()
                                                    event.nativeEvent.stopImmediatePropagation()
                                                }}
                                                onKeyUp={(event) => {
                                                    event.stopPropagation()
                                                    event.nativeEvent.stopImmediatePropagation()
                                                }}
                                                onKeyPress={(event) => {
                                                    event.stopPropagation()
                                                    event.nativeEvent.stopImmediatePropagation()
                                                }}
                                                onClick={(event) => {
                                                    event.stopPropagation()
                                                }}
                                                onChange={(event) => {
                                                    event.stopPropagation()
                                                }}
                                                data-memex-text-field="true"
                                                data-memex-text-field-input="true"
                                            />
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                disabled={
                                                    props.unlinkXProfileState ===
                                                        'running' ||
                                                    props.fetchXProfileState ===
                                                        'running'
                                                }
                                                onClick={
                                                    props.onUnlinkProfileFromX
                                                }
                                                className={'flex-none'}
                                            >
                                                {props.unlinkXProfileState ===
                                                'running'
                                                    ? 'Unlinking...'
                                                    : 'Unlink'}
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={
                                                props.fetchXProfileState ===
                                                'running'
                                            }
                                            onClick={props.onFetchProfileFromX}
                                            className={'justify-center'}
                                        >
                                            {props.fetchXProfileState ===
                                            'running'
                                                ? 'Verifying...'
                                                : 'Verify X.com handle'}
                                        </Button>
                                    )}
                                </div>
                            </div>
                            {PROFILE_SOCIAL_LINK_FIELDS.map((field) => (
                                <div
                                    key={field.key}
                                    className={'flex gap-2 items-center'}
                                >
                                    <span className="w-7 shrink-0 flex justify-center">
                                        <SourceIcon
                                            icon={field.icon}
                                            size="24px"
                                            originalImage={field.originalImage}
                                        />
                                    </span>
                                    <div
                                        className={
                                            'flex flex-1 flex-col gap-1 min-w-0'
                                        }
                                    >
                                        <Input
                                            aria-label={field.label}
                                            onChange={(event) => {
                                                event.stopPropagation()
                                                ;((event) =>
                                                    ((value) => {
                                                        props.onSocialLinkChange(
                                                            field.key,
                                                            value,
                                                        )
                                                    })(event.target.value))(
                                                    event,
                                                )
                                            }}
                                            id={`profile-social-${field.key}`}
                                            value={
                                                props.socialLinks[field.key] ??
                                                ''
                                            }
                                            placeholder={field.placeholder}
                                            onKeyDown={(event) => {
                                                event.stopPropagation()
                                                event.nativeEvent.stopImmediatePropagation()
                                            }}
                                            onKeyUp={(event) => {
                                                event.stopPropagation()
                                                event.nativeEvent.stopImmediatePropagation()
                                            }}
                                            onKeyPress={(event) => {
                                                event.stopPropagation()
                                                event.nativeEvent.stopImmediatePropagation()
                                            }}
                                            onClick={(event) => {
                                                event.stopPropagation()
                                            }}
                                            data-memex-text-field="true"
                                            data-memex-text-field-input="true"
                                        />
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div className={'flex flex-col gap-2 mt-3'}>
                            <div
                                className={
                                    'flex items-center justify-between gap-2'
                                }
                            >
                                <span>Free form link</span>
                                <Button
                                    variant="outline"
                                    size="xs"
                                    onClick={props.onAddOtherSocialLink}
                                    className={'flex-none'}
                                >
                                    <PlusIcon
                                        size="16px"
                                        className="shrink-0"
                                    />
                                    {'Add link'}
                                </Button>
                            </div>
                            {props.socialLinks.other.map((link, index) => (
                                <div
                                    key={`profile-other-link-${index}`}
                                    className={'flex gap-2 items-center'}
                                >
                                    <span className="w-7 shrink-0 flex justify-center">
                                        <LinkIcon
                                            size="24px"
                                            className="shrink-0"
                                        />
                                    </span>
                                    <Input
                                        className="min-w-0 flex-1"
                                        aria-label={`Free form link ${index + 1}`}
                                        onChange={(event) => {
                                            event.stopPropagation()
                                            ;((event) =>
                                                ((value) => {
                                                    props.onOtherSocialLinkChange(
                                                        index,
                                                        value,
                                                    )
                                                })(event.target.value))(event)
                                        }}
                                        value={link}
                                        placeholder="https://example.com"
                                        onKeyDown={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyUp={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onKeyPress={(event) => {
                                            event.stopPropagation()
                                            event.nativeEvent.stopImmediatePropagation()
                                        }}
                                        onClick={(event) => {
                                            event.stopPropagation()
                                        }}
                                        data-memex-text-field="true"
                                        data-memex-text-field-input="true"
                                    />
                                    {index <
                                        props.savedOtherSocialLinkCount && (
                                        <Button
                                            variant="outline"
                                            size="xs"
                                            onClick={() => {
                                                props.onRemoveOtherSocialLink(
                                                    index,
                                                )
                                            }}
                                            className={'flex-none'}
                                        >
                                            <Trash2Icon
                                                size="16px"
                                                className="shrink-0"
                                            />
                                            {'Remove'}
                                        </Button>
                                    )}
                                </div>
                            ))}
                        </div>
                    </AccordionPanel>
                </AccordionItem>
            </Accordion>
        </div>
    )
}

import type { App } from '@/features/core/types'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import noteIconSvg from '@/files/icons/note.svg?raw'
import { Button } from '@/features/core/ui/coss/button'
import { Avatar } from '@/features/core/ui/components/user-profile-identity'
import { createRoot } from 'react-dom/client'
import { OverlayEnvironmentProvider } from '@/features/core/ui/components/overlay'
import { ThemeProvider } from '@/features/ui-theme/provider'
import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import type { ComponentType } from 'react'
import type { ProfileCardTriggerProps } from '@/features/profile-card/types'
import { useResolvedImageCandidate } from '@/features/image-support/ui/use-resolved-image-candidate'
import {
    ExtUIContextProvider,
    type ExtUIContextProviderProps,
} from '@/ui-scripts/context-provider'
import { CommentIcon } from '@/features/icons'

export type HighlightHoverUser = {
    id: string
    name?: string | null
    annotationId?: string
    hasAnnotationNote?: boolean
}
export type HighlightUserBubbleContext = Pick<
    ExtUIContextProviderProps,
    'services' | 'bgModules' | 'events' | 'globalLogic' | 'globalState'
> &
    // The bubbles do not read the capabilities, but the UI context needs
    // them; a host without the full app UI gives none and gets the static
    // avatars.
    Pick<
        Partial<ExtUIContextProviderProps>,
        'shadowRoot' | 'uiCapabilities'
    > & {
        app: App
    }
export const getHighlightUserAvatarFallbackColor = (userId: string): string => {
    void userId
    return getComputedStyle(document.documentElement)
        .getPropertyValue('--muted')
        .trim()
}
export const getHighlightUserAvatarFallbackTextColor = (
    userId: string,
): string => {
    void userId
    return getComputedStyle(document.documentElement)
        .getPropertyValue('--foreground')
        .trim()
}
const getUserAvatarInitial = (user: HighlightHoverUser): string =>
    user.name?.trim().split(/\s+/)[0]?.charAt(0).toUpperCase() || '?'
export type HighlightUserBubblesMountParams = {
    container: HTMLElement
    users: HighlightHoverUser[]
    context?: HighlightUserBubbleContext
}

export function mountHighlightUserBubbles(
    params: HighlightUserBubblesMountParams & {
        ProfileCardTrigger: ComponentType<ProfileCardTriggerProps>
    },
): () => void {
    const context = params.context
    const uiCapabilities = context?.uiCapabilities
    if (!context || !uiCapabilities) {
        return mountStaticAvatarFallback(params.container, params.users)
    }
    const root = createRoot(params.container)
    root.render(
        <OverlayEnvironmentProvider anchor={params.container}>
            <FrontendAppProvider app={context.app}>
                <ThemeProvider>
                    <ExtUIContextProvider
                        {...context}
                        uiCapabilities={uiCapabilities}
                    >
                        <HighlightUserBubbleList
                            context={context}
                            users={params.users}
                            ProfileCardTrigger={params.ProfileCardTrigger}
                        />
                    </ExtUIContextProvider>
                </ThemeProvider>
            </FrontendAppProvider>
        </OverlayEnvironmentProvider>,
    )
    return () => {
        root.unmount()
    }
}
function mountStaticAvatarFallback(
    container: HTMLElement,
    users: HighlightHoverUser[],
): () => void {
    for (const user of users) {
        const item = container.ownerDocument.createElement('span')
        item.className = 'memex-highlight-user-bubble-user'
        item.style.display = 'inline-flex'
        item.style.alignItems = 'center'
        item.style.justifyContent = 'center'
        item.style.position = 'relative'
        item.style.width = '34px'
        item.style.height = '34px'
        const avatar = container.ownerDocument.createElement('span')
        avatar.className =
            'memex-highlight-user-bubble-avatar bg-muted text-foreground text-sm font-medium'
        avatar.title = user.name?.trim() || 'Memex user'
        avatar.style.display = 'inline-flex'
        avatar.style.width = '30px'
        avatar.style.height = '30px'
        avatar.style.overflow = 'hidden'
        avatar.style.alignItems = 'center'
        avatar.style.justifyContent = 'center'
        avatar.textContent = getUserAvatarInitial(user)
        item.appendChild(avatar)
        if (user.hasAnnotationNote) {
            const noteIcon = container.ownerDocument.createElement('span')
            noteIcon.className =
                'memex-highlight-user-bubble-note-icon bg-card text-foreground border'
            noteIcon.setAttribute('aria-label', 'Has notes')
            noteIcon.style.display = 'inline-flex'
            noteIcon.style.alignItems = 'center'
            noteIcon.style.justifyContent = 'center'
            noteIcon.style.position = 'absolute'
            noteIcon.style.right = '0'
            noteIcon.style.bottom = '0'
            noteIcon.style.width = '16px'
            noteIcon.style.height = '16px'
            noteIcon.innerHTML = noteIconSvg
            item.appendChild(noteIcon)
        }
        container.appendChild(item)
    }
    return () => {
        container.replaceChildren()
    }
}
function HighlightUserBubbleList(props: {
    context: HighlightUserBubbleContext
    users: HighlightHoverUser[]
    ProfileCardTrigger: ComponentType<ProfileCardTriggerProps>
}) {
    const { ProfileCardTrigger } = props
    const openAnnotation = (annotationId?: string) => {
        if (!annotationId) {
            return
        }
        props.context.events.emitDetached({
            type: 'sidebarOpen',
            route: 'notes',
            mode: 'sidebar',
            forceOpen: true,
            notesContentEntityId: annotationId,
            initialEditNoteId: annotationId,
        })
    }
    return (
        <span
            className={'inline-flex flex-row items-center gap-1.5 py-1 px-1.5'}
        >
            {props.users.map((user) => (
                <ProfileCardTrigger
                    key={user.id}
                    userId={user.id}
                    fallbackName={user.name}
                    placement={'right-start'}
                >
                    <Button
                        aria-label={`Open ${user.name?.trim() || 'user'} annotation${user.hasAnnotationNote === true ? ', has notes' : ''}`}
                        type={'button'}
                        onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            openAnnotation(user.annotationId)
                        }}
                        variant={'ghost'}
                        size={'sm'}
                        className={'w-8 h-8'}
                    >
                        {
                            <HighlightUserBubbleAvatar
                                hasAnnotationNote={
                                    user.hasAnnotationNote === true
                                }
                                user={user}
                                runtimeConfig={
                                    props.context.services.runtimeConfig
                                }
                            />
                        }
                    </Button>
                </ProfileCardTrigger>
            ))}
        </span>
    )
}
function HighlightUserBubbleAvatar(props: {
    hasAnnotationNote: boolean
    user: HighlightHoverUser
    runtimeConfig: HighlightUserBubbleContext['services']['runtimeConfig']
}) {
    const avatarUrl = getMemexUserAvatarUrl(props.user.id, props.runtimeConfig)
    const { resolvedSrc } = useResolvedImageCandidate(avatarUrl, {
        enabled: avatarUrl != null,
        maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
    })
    return (
        <span
            className={
                'w-8 h-8 inline-flex items-center justify-center relative flex-none'
            }
        >
            <Avatar
                name={props.user.name?.trim() || 'Memex user'}
                avatarSrc={resolvedSrc ?? undefined}
                fallback={getUserAvatarInitial(props.user)}
            />
            {props.hasAnnotationNote ? (
                <span className={'w-4 h-4 absolute right-0 bottom-0'}>
                    <CommentIcon
                        aria-hidden={'true'}
                        className={'w-3 h-3 block'}
                    />
                </span>
            ) : null}
        </span>
    )
}

import { getHostedMemexUrl } from '@/utils/memex-url-utils'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import memexLogoSolidUrl from '@/files/icons/memexlogosolid.svg'
import { secureLinkRel } from '@/utils/secure-link-rel'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { CardTitle } from '@/features/core/ui/coss/card'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
} from '@/features/core/ui/coss/avatar'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Separator } from '@/features/core/ui/coss/separator'

import Icon from '@/features/icons/icon'
import type { ComponentType, FC } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    Button,
    Button as ButtonComponent,
} from '@/features/core/ui/coss/button'
import { Spinner as LoadingIndicator } from '@/features/core/ui/coss/spinner'
import type { TagEntity } from '@app/common/features/page-interactions/types'

import {
    getMemexUserAvatarUrl,
    MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS,
} from '@/utils/user-avatar-url'
import type { Props as DashboardProps } from '@/features/dashboard/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { ViewExpressionInline } from '@/features/views/ui'
import { useResolvedImageCandidateWithBgModules } from '@/features/image-support/ui/use-resolved-image-candidate'
import { SharedViewWelcomeLogic } from './shared-view-welcome-logic'
import { CircleAlertIcon } from '@/features/icons'

export const SharedViewWelcome: FC<{
    token: string
    onNotViewToken: () => void
    Dashboard: ComponentType<DashboardProps>
}> = ({ token, onNotViewToken, Dashboard }) => {
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: SharedViewWelcomeLogic,
        deps: { bgModules: context.bgModules, token },
        inputs: { onNotViewToken },
    })

    const viewOutput = state.viewOutput
    const creatorAvatarCandidateUrl = viewOutput?.creator.userId
        ? getMemexUserAvatarUrl(
              viewOutput.creator.userId,
              context.services.runtimeConfig,
          )
        : undefined
    const { resolvedSrc: creatorAvatarSrc } =
        useResolvedImageCandidateWithBgModules(
            creatorAvatarCandidateUrl,
            context.bgModules,
            { maxAgeMs: MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS },
        )

    if (state.joinedViewId != null) {
        return (
            <Dashboard
                {...context}
                initialSelectedDashboardViewId={state.joinedViewId}
            />
        )
    }

    if (state.loadState === 'running' || viewOutput == null) {
        return (
            <div
                className={cn(
                    'relative min-h-screen flex flex-col items-center justify-center gap-6 p-8 bg-background text-foreground',
                    undefined,
                )}
            >
                <SharedViewHeroBackground />
                <div
                    className={cn(
                        'relative z-1 flex items-center justify-center',
                        undefined,
                    )}
                >
                    <LoadingIndicator role="status" aria-label="Loading" />
                </div>
            </div>
        )
    }

    const tagById = new Map<string, TagEntity>(
        viewOutput.tagEntities.map((tag) => [tag.id, tag]),
    )
    const canJoinAsCollaborator =
        viewOutput.canJoinAsCollaborator === true &&
        viewOutput.accessMode === 'public_link_contribute'
    const creatorName = viewOutput.creator.name?.trim() || 'Someone'
    const creatorHandle = formatMemexHandle(viewOutput.creator.socials.memex)

    return (
        <div
            className={cn(
                'relative min-h-screen flex flex-col items-center justify-center gap-6 p-8 bg-background text-foreground',
                undefined,
            )}
        >
            <SharedViewHeroBackground />
            <Card className={cn('relative z-1 w-full max-w-170', undefined)}>
                <CardPanel className="m-2">
                    <div className="flex flex-col gap-6">
                        <div className={cn('flex flex-col', undefined)}>
                            <div
                                className={cn(
                                    'flex flex-col gap-2 min-w-0',
                                    undefined,
                                )}
                            >
                                <span
                                    className={cn(
                                        'flex items-center gap-2 min-w-0',
                                        undefined,
                                    )}
                                >
                                    <Avatar>
                                        <AvatarImage
                                            src={creatorAvatarSrc ?? undefined}
                                            alt={creatorName}
                                        />
                                        <AvatarFallback>
                                            {creatorName.slice(0, 1)}
                                        </AvatarFallback>
                                    </Avatar>
                                    <span
                                        className={cn(
                                            'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                                            undefined,
                                        )}
                                    >
                                        {creatorName}
                                    </span>
                                    <span
                                        className={cn('flex-none', undefined)}
                                    >
                                        Invites you to
                                    </span>
                                    {creatorHandle ? (
                                        <span
                                            className={cn(
                                                'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap',
                                                undefined,
                                            )}
                                        >
                                            {creatorHandle}
                                        </span>
                                    ) : null}
                                </span>
                                <CardTitle
                                    render={<h1 />}
                                    className={cn('m-0', undefined)}
                                >
                                    {viewOutput.view.title}
                                </CardTitle>
                                {viewOutput.view.description ? (
                                    <span className={cn('m-0', undefined)}>
                                        {viewOutput.view.description}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                        {canJoinAsCollaborator ? (
                            <Alert
                                className={cn('flex-col', undefined)}
                                variant={'info'}
                                role="status"
                            >
                                <AlertDescription
                                    className="min-w-0"
                                    role="status"
                                >
                                    <div className="flex flex-col items-start gap-2">
                                        <CircleAlertIcon
                                            size={'24px'}
                                            className={cn(
                                                'shrink-0',
                                                cn(
                                                    'flex-none mt-0.25',
                                                    undefined,
                                                ),
                                            )}
                                        />
                                        <span>
                                            This is a collaborative view that
                                            adds anything matching the following
                                            query from your library. If you
                                            leave your collaborators will not
                                            have access anymore.
                                        </span>
                                    </div>
                                </AlertDescription>
                                <Separator className="my-2" />
                                <ScrollArea className="flex min-w-0 flex-col">
                                    <ViewExpressionInline
                                        expression={
                                            viewOutput.view.scope.expression
                                        }
                                        tagById={tagById}
                                    />
                                </ScrollArea>
                            </Alert>
                        ) : null}
                        <div
                            className={cn(
                                'flex items-center justify-end gap-3 max-sm:items-stretch max-sm:flex-col',
                                undefined,
                            )}
                        >
                            <ButtonComponent
                                size="default"
                                loading={
                                    state.joinState === 'running' &&
                                    !canJoinAsCollaborator
                                }
                                onClick={() => void logic.joinView('viewer')}
                                variant={
                                    canJoinAsCollaborator
                                        ? 'outline'
                                        : 'default'
                                }
                            >
                                {'Join View-Only'}
                            </ButtonComponent>
                            {canJoinAsCollaborator ? (
                                <ButtonComponent
                                    size="default"
                                    loading={state.joinState === 'running'}
                                    onClick={() =>
                                        void logic.joinView('writer')
                                    }
                                    variant={'default'}
                                >
                                    {'Join as Collaborator'}
                                </ButtonComponent>
                            ) : null}
                        </div>
                        {state.joinError ? (
                            <Alert
                                className={cn('', undefined)}
                                variant={'error'}
                                role="status"
                            >
                                {state.joinError}
                            </Alert>
                        ) : null}
                    </div>
                </CardPanel>
            </Card>
            <footer
                className={cn(
                    'fixed inset-x-0 bottom-0 z-1 w-full flex items-center justify-between gap-4 py-4 px-8',
                    undefined,
                )}
            >
                <Button
                    variant="link"
                    render={
                        <a
                            href={getHostedMemexUrl('/')}
                            aria-label={'Memex'}
                            rel={secureLinkRel(undefined, undefined)}
                            className={cn(
                                'inline-flex items-center',
                                undefined,
                            )}
                        />
                    }
                    className={cn('inline-flex items-center', undefined)}
                >
                    <img src={memexLogoSolidUrl} alt="" className="size-14" />
                    <span>memex</span>
                </Button>
                <nav
                    aria-label={'Footer navigation'}
                    className={cn('flex items-center gap-4', undefined)}
                >
                    <Button
                        variant="link"
                        render={
                            <a
                                href={'https://x.com/memexgarden'}
                                target={'_blank'}
                                aria-label={'Memex on X'}
                                rel="noopener noreferrer"
                                className={cn(
                                    'inline-flex items-center justify-center',
                                    undefined,
                                )}
                            />
                        }
                        className={cn('', undefined)}
                    >
                        <Icon icon="xLogo" size="18px" />
                    </Button>
                    <Button
                        variant="link"
                        render={
                            <a
                                href={getHostedMemexUrl('/privacy')}
                                aria-label="Privacy"
                                rel={secureLinkRel(undefined, undefined)}
                            />
                        }
                        className={cn('', undefined)}
                    >
                        Privacy
                    </Button>
                    <Button
                        variant="link"
                        render={
                            <a
                                href={getHostedMemexUrl('/terms')}
                                aria-label="Terms"
                                rel={secureLinkRel(undefined, undefined)}
                            />
                        }
                        className={cn('', undefined)}
                    >
                        Terms
                    </Button>
                </nav>
            </footer>
        </div>
    )
}
function formatMemexHandle(memexHandle: string | null): string | null {
    const trimmedHandle = memexHandle?.trim()
    if (!trimmedHandle) {
        return null
    }

    return trimmedHandle.startsWith('@') ? trimmedHandle : `@${trimmedHandle}`
}
const SharedViewHeroBackground: FC = () => {
    return <div />
}

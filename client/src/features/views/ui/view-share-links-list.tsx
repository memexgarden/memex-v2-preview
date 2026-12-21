import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Empty as ConsolidatedEmptyState } from '@/features/core/ui/coss/empty'
import type {
    ViewListItem,
    ViewSharingLinkListItem,
} from '@app/common/features/views/types'
import type { ViewsRouteLogic } from './views-route-logic'
import { CheckIcon, CopyIcon, XIcon } from '@/features/icons'

function getSharingPermissionLabel(link: ViewSharingLinkListItem) {
    return link.accessMode === 'public_link_contribute' ? 'Contribute' : 'Read'
}

function getSharingParticipantsLabel(link: ViewSharingLinkListItem) {
    const names = link.grants
        .map((grant) => grant.profile?.name?.trim())
        .filter((name): name is string => Boolean(name))

    if (names.length === 0) {
        return 'Anyone with link'
    }

    return names.join(', ')
}

export function ViewShareLinksList(props: {
    view: ViewListItem
    links: ViewSharingLinkListItem[]
    deletingSharedViewLinkId: string | null
    copiedSharedViewLinkId: string | null
    onCopyLink: ViewsRouteLogic['copyExistingSharedViewLink']
    onDeleteLink: ViewsRouteLogic['deleteSharedViewLink']
    buildLinkUrl: ViewsRouteLogic['buildPublicViewUrl']
}) {
    return (
        <section className={'flex flex-auto min-h-0 flex-col mt-auto'}>
            <ScrollArea className={'flex flex-col'}>
                <div className={'flex flex-col gap-3 pt-4 pr-6 pb-6 pl-6'}>
                    <h3>Active Sharing Links</h3>
                    {props.links.length === 0 ? (
                        <ConsolidatedEmptyState>
                            No active sharing links for this view.
                        </ConsolidatedEmptyState>
                    ) : (
                        <div className={cn('flex flex-col gap-3')}>
                            {props.links.map((link) => (
                                <Card
                                    key={link.sharedResourceId}
                                    className="min-w-0"
                                >
                                    <CardPanel>
                                        <div className="flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch">
                                            <div
                                                className={cn(
                                                    'flex min-w-0 flex-1 flex-col gap-2',
                                                )}
                                            >
                                                <div>
                                                    {link.publicToken
                                                        ? props.buildLinkUrl(
                                                              link.publicToken,
                                                              props.view,
                                                          )
                                                        : 'Sharing link'}
                                                </div>
                                                <div>
                                                    <Badge
                                                        className={cn(
                                                            'inline-flex items-center h-6',
                                                        )}
                                                    >
                                                        {getSharingPermissionLabel(
                                                            link,
                                                        )}
                                                    </Badge>
                                                    <span>
                                                        {getSharingParticipantsLabel(
                                                            link,
                                                        )}
                                                    </span>
                                                </div>
                                            </div>
                                            <div
                                                className={cn(
                                                    'flex shrink-0 items-center justify-end gap-2',
                                                )}
                                            >
                                                <ButtonComponent
                                                    size={'sm'}
                                                    loading={
                                                        props.deletingSharedViewLinkId ===
                                                        link.sharedResourceId
                                                    }
                                                    disabled={
                                                        props.deletingSharedViewLinkId ===
                                                        link.sharedResourceId
                                                    }
                                                    onClick={() =>
                                                        void props.onDeleteLink(
                                                            link,
                                                        )
                                                    }
                                                    variant={'outline'}
                                                >
                                                    <XIcon className="shrink-0" />
                                                    {'Remove link'}
                                                </ButtonComponent>
                                                <ButtonComponent
                                                    size="sm"
                                                    disabled={!link.publicToken}
                                                    onClick={() =>
                                                        props.onCopyLink(link)
                                                    }
                                                    variant={'outline'}
                                                >
                                                    {props.copiedSharedViewLinkId ===
                                                    link.sharedResourceId ? (
                                                        <CheckIcon className="shrink-0" />
                                                    ) : (
                                                        <CopyIcon className="shrink-0" />
                                                    )}
                                                    {props.copiedSharedViewLinkId ===
                                                    link.sharedResourceId
                                                        ? 'Copied!'
                                                        : 'Copy'}
                                                </ButtonComponent>
                                            </div>
                                        </div>
                                    </CardPanel>
                                </Card>
                            ))}
                        </div>
                    )}
                </div>
            </ScrollArea>
        </section>
    )
}

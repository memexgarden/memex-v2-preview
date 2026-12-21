import { Fragment, type ReactNode } from 'react'
import { AvatarGroup, AvatarGroupCount } from '@/features/core/ui/coss/avatar'
import { useOverlay } from '../overlay'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { GlassesIcon, PenIcon, type AppIcon } from '@/features/icons'

export type AccessAvatarGroupsAccess = {
    write: string[]
    read: string[]
}

export type AccessAvatarGroupsProps = {
    access: AccessAvatarGroupsAccess
    renderAvatar: (userId: string) => ReactNode
    maxVisibleAvatars?: number
    writeTooltip?: string
    readTooltip?: string
}

function normalizeUserIds(userIds: string[]): string[] {
    return [
        ...new Set(
            userIds
                .map((userId) => userId.trim())
                .filter((userId) => userId.length > 0),
        ),
    ]
}

function AccessAvatarStack(props: {
    userIds: string[]
    maxVisibleAvatars: number
    renderAvatar: (userId: string) => ReactNode
}) {
    const visibleUserIds = props.userIds.slice(0, props.maxVisibleAvatars)
    const hiddenCount = Math.max(
        0,
        props.userIds.length - visibleUserIds.length,
    )

    return (
        <AvatarGroup>
            {visibleUserIds.map((userId) => (
                <Fragment key={userId}>{props.renderAvatar(userId)}</Fragment>
            ))}
            {hiddenCount > 0 ? (
                <AvatarGroupCount
                    aria-label={`${hiddenCount} more users`}
                    title={`${hiddenCount} more users`}
                >
                    +{hiddenCount}
                </AvatarGroupCount>
            ) : null}
        </AvatarGroup>
    )
}

function AccessGroupIcon(props: { icon: AppIcon; tooltip?: string }) {
    const icon = (
        <span aria-label={props.tooltip}>
            <props.icon className="shrink-0" />
        </span>
    )

    if (!props.tooltip) {
        return icon
    }

    return <LazyTooltip render={icon} content={props.tooltip} />
}

export function AccessAvatarGroups(props: AccessAvatarGroupsProps) {
    const maxVisibleAvatars = props.maxVisibleAvatars ?? 4
    const writeUserIds = normalizeUserIds(props.access.write)
    const readUserIds = normalizeUserIds(props.access.read)

    if (writeUserIds.length === 0 && readUserIds.length === 0) {
        return <span>Private</span>
    }

    return (
        <div className="flex items-center gap-3">
            {writeUserIds.length > 0 ? (
                <div
                    className="flex items-center gap-2"
                    aria-label="Write access"
                >
                    <AccessGroupIcon
                        icon={PenIcon}
                        tooltip={props.writeTooltip}
                    />
                    <AccessAvatarStack
                        userIds={writeUserIds}
                        maxVisibleAvatars={maxVisibleAvatars}
                        renderAvatar={props.renderAvatar}
                    />
                </div>
            ) : null}
            {readUserIds.length > 0 ? (
                <div
                    className="flex items-center gap-2"
                    aria-label="Read access"
                >
                    <AccessGroupIcon
                        icon={GlassesIcon}
                        tooltip={props.readTooltip}
                    />
                    <AccessAvatarStack
                        userIds={readUserIds}
                        maxVisibleAvatars={maxVisibleAvatars}
                        renderAvatar={props.renderAvatar}
                    />
                </div>
            ) : null}
        </div>
    )
}

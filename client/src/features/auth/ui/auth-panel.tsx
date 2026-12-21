import type { ReactNode } from 'react'
import {
    Card,
    CardFrame,
    CardFrameDescription,
    CardFrameHeader,
    CardFrameTitle,
    CardPanel,
} from '@/features/core/ui/coss/card'
import Icon from '@/features/icons/icon'
import type { IconKeys } from '@/features/icons/types'

/** The card around the sign-in form. In the dialog of an instance, the dialog is that card. */
export function AuthPanel(props: {
    framed?: boolean
    icon: IconKeys | null
    logoSrc?: string
    logoShape?: 'default' | 'avatar'
    title: string
    description: string | null
    footer?: ReactNode
    children: ReactNode
}) {
    const { icon, logoSrc } = props
    const header = (
        <CardFrameHeader>
            <div className="flex items-center gap-3">
                {icon ? (
                    <Icon icon={icon} size={32} />
                ) : (
                    logoSrc && (
                        <img
                            src={logoSrc}
                            alt=""
                            className={
                                props.logoShape === 'avatar'
                                    ? 'size-12 shrink-0 object-cover'
                                    : 'size-12 shrink-0 object-contain'
                            }
                        />
                    )
                )}
                <div className="flex flex-col text-left items-start">
                    <CardFrameTitle render={<h1 />} className="self-start">
                        {props.title}
                    </CardFrameTitle>
                    {props.description && (
                        <CardFrameDescription className="self-start">
                            {props.description}
                        </CardFrameDescription>
                    )}
                </div>
            </div>
        </CardFrameHeader>
    )
    const content = (
        <CardPanel>
            <div className="flex flex-col gap-4">{props.children}</div>
        </CardPanel>
    )
    if (props.framed) {
        return (
            <main>
                {header}
                {content}
            </main>
        )
    }
    return (
        <CardFrame className="relative z-1 w-full max-w-sm">
            {header}
            <Card>{content}</Card>
            {props.footer}
        </CardFrame>
    )
}

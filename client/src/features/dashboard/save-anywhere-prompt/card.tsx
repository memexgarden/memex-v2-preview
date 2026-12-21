import { Card } from '@/features/core/ui/coss/card'
import { CardHeader, CardAction, CardPanel } from '@/features/core/ui/coss/card'
import { Button } from '@/features/core/ui/coss/button'
import { CardTitle } from '@/features/core/ui/coss/card'
import Icon from '@/features/icons/icon'
import type { SaveAnywherePromptContent } from '../ui/save-anywhere-prompt-logic'
import { XIcon } from '@/features/icons'

export function SaveAnywherePromptCard({
    content,
    onDismiss,
    onOpenUrl,
}: {
    content: SaveAnywherePromptContent
    onDismiss: () => void
    onOpenUrl: (url: string) => void
}) {
    return (
        <div
            className={
                'fixed right-4 bottom-(--save-anywhere-bottom) left-4 z-1000 animate-in fade-in slide-in-from-right-12 duration-300 sm:bottom-4 sm:left-auto sm:w-80'
            }
            style={
                {
                    '--save-anywhere-bottom':
                        'calc(5rem + var(--memex-native-safe-area-inset-bottom, 0px))',
                } as Record<string, string>
            }
        >
            <Card aria-label={content.title}>
                <CardHeader>
                    <CardTitle>
                        <span className="text-xl">{content.title}</span>
                    </CardTitle>
                    <CardAction>
                        <Button
                            aria-label="Close"
                            onClick={onDismiss}
                            variant={'ghost'}
                            size="icon-xs"
                        >
                            {<XIcon />}
                        </Button>
                    </CardAction>
                </CardHeader>
                <CardPanel>
                    <div className="flex flex-wrap gap-2">
                        {content.buttons.map((button) => (
                            <Button
                                key={button.label}
                                onClick={() => onOpenUrl(button.url)}
                                variant={'outline'}
                                size="default"
                            >
                                {<Icon icon={button.icon} size={16} />}
                                {button.label}
                            </Button>
                        ))}
                    </div>
                </CardPanel>
            </Card>
        </div>
    )
}

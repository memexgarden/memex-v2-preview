import { Badge } from '@/features/core/ui/coss/badge'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab,
} from '@/features/core/ui/coss/tabs'
import { getContentCreditPriceItem } from '@/features/entitlements/ui/credit-price-rows'
import { CoinsIcon, StarIcon } from '@/features/icons'
import { SourceIcon } from '@/features/icons/source-icon'
import { formatCreditsPrice } from '@app/common/features/entitlements/utils/usage-balance'
import type { ContentType } from '@app/common/features/page-interactions/types'

const FREE_CONTENT = [
    'web',
    'pdf',
    'image',
    'annotation',
    'selector',
    'substack',
] as const satisfies readonly ContentType[]

const SOCIAL_API_CONTENT = [
    'twitter',
    'twitterProfile',
    'youtube',
    'youtubeShorts',
    'instagram',
    'instagramProfile',
    'tiktok',
    'facebook',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'reddit',
    'rumble',
] as const satisfies readonly ContentType[]

function ContentTypeRow({ type, free }: { type: ContentType; free?: boolean }) {
    const { label, micros, icon, originalImage } =
        getContentCreditPriceItem(type)
    const price = formatCreditsPrice(micros)
    const supportsOwnKey = type === 'twitter' || type === 'twitterProfile'
    return (
        <li className="flex items-start justify-between gap-2 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="flex min-w-0 items-center gap-2">
                    <SourceIcon
                        icon={type === 'rumble' ? 'rumbleLogo' : icon}
                        originalImage={type === 'rumble' || originalImage}
                        size={16}
                    />
                    {type === 'pdf' ? 'PDFs' : label}
                </span>
                {supportsOwnKey && (
                    <Badge variant="outline">Bring your own key</Badge>
                )}
            </div>
            {free ? (
                <Badge variant="success">Enabled</Badge>
            ) : (
                <span className="shrink-0 text-sm text-muted-foreground">
                    {price} {price === '1' ? 'credit' : 'credits'}
                </span>
            )}
        </li>
    )
}

export function SetupContentTypes() {
    return (
        <Tabs defaultValue="free">
            <TabsList aria-label="Content type pricing" className="w-full">
                <TabsTab value="free" className="basis-0">
                    <StarIcon aria-hidden="true" className="text-info" />
                    Free
                </TabsTab>
                <TabsTab value="paid" className="basis-0">
                    <CoinsIcon aria-hidden="true" className="text-warning" />
                    Pay per use
                </TabsTab>
            </TabsList>
            <TabsPanel value="free" className="h-72 flex-none">
                <ScrollArea overscrollContain scrollbarGutter scrollFade>
                    <ul className="m-0 list-none divide-y p-0 text-sm">
                        {FREE_CONTENT.map((type) => (
                            <ContentTypeRow key={type} type={type} free />
                        ))}
                    </ul>
                </ScrollArea>
            </TabsPanel>
            <TabsPanel value="paid" className="h-72 flex-none">
                <ScrollArea overscrollContain scrollbarGutter scrollFade>
                    <ul className="m-0 list-none divide-y p-0 text-sm">
                        {SOCIAL_API_CONTENT.map((type) => (
                            <ContentTypeRow key={type} type={type} />
                        ))}
                    </ul>
                </ScrollArea>
            </TabsPanel>
        </Tabs>
    )
}

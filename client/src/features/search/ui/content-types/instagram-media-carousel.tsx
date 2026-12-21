import {
    SocialMediaPreviewGrid,
    type SocialMediaPreviewItem,
} from '../result-cards/utils/top-level-helpers'
import { ExtUIContextType } from '@/ui-scripts/types'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    getInstagramCarouselView,
    InstagramCarouselLogic,
} from './instagram-carousel-logic'
import { ChevronLeftIcon, ChevronRightIcon } from '@/features/icons'

export const InstagramMediaCarousel = ({
    bgModules,
    items,
}: {
    bgModules?: ExtUIContextType['bgModules']
    items: SocialMediaPreviewItem[]
}) => {
    const { logic, state } = useLogic({
        LogicClass: InstagramCarouselLogic,
        deps: {},
        inputs: { itemCount: items.length },
    })
    const carouselView = getInstagramCarouselView(state)
    const currentItem = items[carouselView.currentIndex]
    if (!currentItem) {
        return null
    }
    return (
        <div
            data-testid="instagram-media-carousel"
            data-preview-count={items.length}
            className="f3-ThumbnailContainer relative"
        >
            <SocialMediaPreviewGrid
                items={[currentItem]}
                bgModules={bgModules}
            />
            {carouselView.canShowPrevious ? (
                <Button
                    aria-label="Previous Instagram media"
                    data-result-card-interactive="true"
                    onClick={logic.showPrevious}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-1/2 left-2 -translate-y-1/2"
                >
                    <ChevronLeftIcon size="16px" className="shrink-0" />
                </Button>
            ) : null}
            {carouselView.canShowNext ? (
                <Button
                    aria-label="Next Instagram media"
                    data-result-card-interactive="true"
                    onClick={logic.showNext}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute top-1/2 right-2 -translate-y-1/2"
                >
                    <ChevronRightIcon size="16px" className="shrink-0" />
                </Button>
            ) : null}
            {carouselView.canNavigate ? (
                <Badge
                    variant="secondary"
                    className="absolute right-2 bottom-2 pointer-events-none"
                >
                    {carouselView.currentIndex + 1}/{items.length}
                </Badge>
            ) : null}
        </div>
    )
}

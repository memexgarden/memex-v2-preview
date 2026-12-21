import { cn } from '@/features/core/ui/coss/lib/utils'
import { cva } from 'class-variance-authority'
import Icon from '@/features/icons/icon'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    EmptyViewsIconGridLogic,
    EMPTY_VIEWS_ICON_GRID_ITEMS,
    getServiceIconFilePath,
    type EmptyViewsIconGridItem,
} from './empty-views-icon-grid-logic'

const emptyViewsIconGridDeps = {}

const EmptyViewsIconGridTile = (props: {
    item: EmptyViewsIconGridItem
    isActive: boolean
}) => (
    <span
        data-empty-views-icon-active={props.isActive ? 'true' : undefined}
        className={cn(
            'relative inline-flex items-center justify-center w-full h-full min-w-0 min-h-0',
            emptyViewsIconTileVariants({ isActive: props.isActive }),
            undefined,
        )}
    >
        <Icon
            filePath={getServiceIconFilePath(props.item.icon)}
            size={props.item.iconSize ?? 28}
            originalImage={props.item.originalImage}
        />
    </span>
)
export const EmptyViewsIconGrid = () => {
    const { logic, state } = useLogic({
        LogicClass: EmptyViewsIconGridLogic,
        deps: emptyViewsIconGridDeps,
    })

    return (
        <div
            aria-hidden={'true'}
            data-testid={'empty-views-icon-grid'}
            className={cn(
                'fixed inset-0 w-screen h-dvh min-h-0 z-0 p-0 overflow-hidden pointer-events-none',
                undefined,
            )}
        >
            <div className={cn('absolute inset-0 z-2 bg-muted', undefined)} />
            <div
                className={cn(
                    'absolute inset-0 grid grid-cols-24 grid-rows-15 place-items-center gap-6 p-0 max-lg:grid-cols-18 max-lg:grid-rows-20 max-sm:gap-3 max-sm:grid-cols-12 max-sm:grid-rows-30',
                    undefined,
                )}
            >
                {EMPTY_VIEWS_ICON_GRID_ITEMS.map((item, index) => (
                    <EmptyViewsIconGridTile
                        key={item.id}
                        item={item}
                        isActive={logic.isTileActive(
                            index,
                            state.activeTileIndexSet,
                        )}
                    />
                ))}
            </div>
        </div>
    )
}
const emptyViewsIconTileVariants = cva('', {
    variants: {
        isActive: {
            true: 'z-3',
            false: 'z-1',
        },
    },
})

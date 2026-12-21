import { Capabilities } from './capabilities'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { UniversalResultCard } from '@/features/search/ui/result-cards'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { Button } from '@/features/core/ui/coss/button'
import { SourceIcon } from '@/features/icons/source-icon'
import { useLogic } from '@/features/core/logic/use-logic'
import { exampleGroups, getExampleEntities } from './example-entities'
import { CaptureCarouselLogic } from './capture-carousel-logic'

export default function LibraryExamples({
    layout,
}: {
    layout: 'capture' | 'agents'
}) {
    return layout === 'capture' ? <CapturedItems /> : <Capabilities />
}

function CapturedItems() {
    const { logic, state } = useLogic({
        LogicClass: CaptureCarouselLogic,
        deps: {},
    })
    const { viewport, track } = logic
    return (
        <div className="flex flex-col gap-8">
            <div
                className="mx-auto flex max-w-5xl flex-wrap justify-center gap-3 p-1 sm:gap-4"
                role="group"
                aria-label="Show a saved example"
            >
                {exampleGroups.map(({ label, icon }) => (
                    <Button
                        key={label}
                        size="lg"
                        variant={
                            state.selected === label ? 'default' : 'outline'
                        }
                        onClick={() => logic.show(label)}
                        aria-pressed={state.selected === label}
                    >
                        <SourceIcon
                            icon={icon}
                            originalImage={icon !== 'xLogo'}
                            size={18}
                        />
                        {label}
                    </Button>
                ))}
            </div>
            <div
                ref={viewport}
                className="min-h-96 touch-pan-y touch-pinch-zoom cursor-grab select-none overflow-hidden mask-x-from-90% mask-x-to-100% active:cursor-grabbing"
                onPointerEnter={logic.enter}
                onPointerLeave={logic.leave}
                onPointerDown={logic.grab}
                onPointerMove={logic.move}
                onPointerUp={logic.release}
                onPointerCancel={logic.release}
                onLostPointerCapture={logic.release}
            >
                <div
                    ref={track}
                    className="relative flex w-max items-start pt-2"
                >
                    <CardTrack />
                </div>
            </div>
        </div>
    )
}

function CardTrack() {
    const { globalLogic } = useUIContext()
    const state = useLogicState(globalLogic)
    const { cards, tail } = getExampleEntities(state.contentEntities)
    return (
        <>
            {[cards, tail].map((group, i) => (
                <div
                    key={i}
                    aria-hidden={i === 1}
                    className="flex items-start gap-4 pr-4"
                >
                    {group.map(({ entity, showTags, label }) => (
                        <div
                            className="w-72 sm:w-80"
                            key={label + entity.id}
                            data-example={label}
                        >
                            <LibraryCard entity={entity} showTags={showTags} />
                        </div>
                    ))}
                </div>
            ))}
        </>
    )
}

function LibraryCard({
    entity,
    showTags,
}: {
    entity: ContentEntity | undefined
    showTags: boolean
}) {
    if (!entity) return null
    return (
        // The example cards have no save date, so their title rows need no trailing space.
        <div
            inert
            className="**:has-data-result-card-mobile-action-target:mr-0 **:data-node-view-wrapper:**:data-editor-id:mb-3"
        >
            <UniversalResultCard
                entity={entity}
                hideMetadataFooter={!showTags}
                viewMode="grid"
                disableActions
                suppressActionControls
                disableClickToExpand
                selectOnlyInteractions
                annotationHydrationState="success"
                collapsedTextLines={4}
            />
        </div>
    )
}

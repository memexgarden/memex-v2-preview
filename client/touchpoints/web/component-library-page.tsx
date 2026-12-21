import { TreeExamples } from '@/features/core/ui/components/resource-row/examples'
import { DropZoneExamples } from '@/features/core/ui/project-registry/drop-zone/examples'
import { FeatureTitleExamples } from '@/features/core/ui/project-registry/feature-title/examples'
import { TileExamples } from '@/features/core/ui/project-registry/tile/examples'
import {
    OverlayBadge,
    OverlayButton,
} from '@/features/core/ui/project-registry/overlay-button/overlay-button'
import { SAVE_FEATURE_PREVIEW_IMAGE_URL } from './website/features/landing-page/ui/preview-image-urls'
import { ComponentPatterns, Pattern } from './component-patterns'
import { ComponentLibraryPage } from '@/features/component-library/ui/component-library-page'
import { LazyTooltipExamples } from '@/features/core/ui/components/lazy-tooltip/examples'
import { ResponsiveMenuExamples } from '@/features/core/ui/components/responsive-menu/examples'
import { ResponsiveSelectExamples } from '@/features/core/ui/components/responsive-select/examples'
import { WebAppWrapper } from './app-routes'
import { Separator } from '@/features/core/ui/coss/separator'
import { SettingsExamples } from './component-settings'

import { LibraryIcon, SearchIcon } from '@/features/icons'
import {
    SidebarProvider,
    Sidebar,
    SidebarTrigger,
    SidebarHeader,
    SidebarContent,
    SidebarGroup,
    SidebarMenu,
    SidebarMenuItem,
    SidebarMenuButton,
    useSidebar,
} from '@/features/core/ui/coss/sidebar'
import {
    Autocomplete,
    AutocompleteInput,
    AutocompleteList,
    AutocompleteItem,
    AutocompleteEmpty,
} from '@/features/core/ui/coss/autocomplete'
import {
    Breadcrumb,
    BreadcrumbList,
    BreadcrumbItem,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@/features/core/ui/coss/breadcrumb'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    ComponentLibraryNavLogic,
    type SearchResult,
} from './component-library-logic'

const loadCatalogue = async () => Catalogue

export function MemexComponentLibraryPage() {
    return (
        <WebAppWrapper
            routeModule={loadCatalogue}
            setupOptions={{
                disableExtensionAuthSync: true,
                disableAuthBootstrap: true,
                skipAuthBootGate: true,
            }}
        >
            {(_, Gallery) => (
                <SidebarProvider>
                    <Gallery />
                </SidebarProvider>
            )}
        </WebAppWrapper>
    )
}

function Catalogue() {
    const { setOpenMobile } = useSidebar()
    const { logic, state } = useLogic({
        LogicClass: ComponentLibraryNavLogic,
        deps: {},
        inputs: { setOpenMobile },
    })
    const { mount, revealActiveLink } = logic
    return (
        <>
            <Sidebar>
                <nav
                    aria-label="Component library"
                    className="flex min-h-0 flex-1 flex-col"
                >
                    <Autocomplete
                        inline
                        open
                        autoHighlight="always"
                        keepHighlight
                        mode="none"
                        value={state.query}
                        items={state.results}
                        itemToStringValue={(item) => item.title}
                        onValueChange={logic.search}
                    >
                        <SidebarHeader>
                            <div className="flex flex-col gap-4 p-2">
                                <div className="flex items-center gap-2 font-semibold">
                                    <LibraryIcon className="size-5" />
                                    Memex UI
                                </div>
                                <AutocompleteInput
                                    showClear
                                    startAddon={<SearchIcon />}
                                    placeholder="Search components"
                                    aria-label="Search components"
                                />
                            </div>
                        </SidebarHeader>
                        {state.searching ? (
                            <div className="flex min-h-0 flex-1 flex-col px-2">
                                <AutocompleteEmpty>
                                    No matching components
                                </AutocompleteEmpty>
                                <AutocompleteList>
                                    {(item: SearchResult) => (
                                        <AutocompleteItem
                                            key={item.id}
                                            value={item}
                                            onClick={() => logic.jump(item)}
                                        >
                                            <div className="flex min-w-0 flex-col">
                                                <span>{item.title}</span>
                                                <span className="text-xs text-muted-foreground">
                                                    {item.detail}
                                                </span>
                                            </div>
                                        </AutocompleteItem>
                                    )}
                                </AutocompleteList>
                            </div>
                        ) : (
                            <SidebarContent>
                                {state.groups.map((group) => (
                                    <SidebarGroup key={group.title}>
                                        <div className="flex flex-col gap-3 px-2 pb-3">
                                            <h2 className="text-lg font-semibold text-foreground">
                                                {group.title}
                                            </h2>
                                            <Separator />
                                        </div>
                                        <SidebarMenu>
                                            {group.items.map((item) => (
                                                <SidebarMenuItem key={item.id}>
                                                    <SidebarMenuButton
                                                        isActive={
                                                            state.active ===
                                                            item
                                                        }
                                                        render={
                                                            <a
                                                                ref={
                                                                    state.active ===
                                                                    item
                                                                        ? revealActiveLink
                                                                        : undefined
                                                                }
                                                                aria-label={
                                                                    item.title
                                                                }
                                                                aria-current={
                                                                    state.active ===
                                                                    item
                                                                        ? 'location'
                                                                        : undefined
                                                                }
                                                                href={
                                                                    '#' +
                                                                    item.id
                                                                }
                                                                onClick={(
                                                                    event,
                                                                ) =>
                                                                    logic.follow(
                                                                        event,
                                                                        item,
                                                                    )
                                                                }
                                                            />
                                                        }
                                                    >
                                                        <span className="text-base">
                                                            {item.title}
                                                        </span>
                                                    </SidebarMenuButton>
                                                </SidebarMenuItem>
                                            ))}
                                        </SidebarMenu>
                                    </SidebarGroup>
                                ))}
                            </SidebarContent>
                        )}
                    </Autocomplete>
                </nav>
            </Sidebar>
            <div ref={mount} className="flex min-w-0 flex-1 flex-col gap-8">
                <div
                    data-catalogue-toolbar=""
                    className="sticky top-0 z-10 flex items-center gap-3 border-b bg-background py-3"
                >
                    <SidebarTrigger aria-label="Toggle component navigation" />
                    <Breadcrumb>
                        <BreadcrumbList>
                            <BreadcrumbItem>
                                {state.active?.group}
                            </BreadcrumbItem>
                            <BreadcrumbSeparator />
                            <BreadcrumbItem>
                                <BreadcrumbPage>
                                    {state.active?.title}
                                </BreadcrumbPage>
                            </BreadcrumbItem>
                        </BreadcrumbList>
                    </Breadcrumb>
                </div>
                <div
                    id="patterns"
                    data-catalogue="Patterns"
                    className="flex min-w-0 flex-col gap-8"
                >
                    <ComponentPatterns />
                </div>
                <SettingsExamples />
                <div
                    id="controls"
                    data-catalogue="Components"
                    className="flex min-w-0 flex-col gap-6"
                >
                    <h2 className="text-xl font-semibold">Components</h2>
                    <ComponentLibraryPage header={null} />
                </div>
                <div
                    data-catalogue="Memex"
                    className="flex min-w-0 flex-col gap-6"
                >
                    <h2 className="text-xl font-semibold">Memex components</h2>
                    <LazyTooltipExamples />
                    <TreeExamples />
                    <DropZoneExamples />
                    <TileExamples />
                    <FeatureTitleExamples />
                    <Pattern
                        id="media-overlay"
                        title="Media overlay"
                        parts="OverlayBadge · OverlayButton"
                    >
                        <div className="relative max-w-lg">
                            <img
                                src={SAVE_FEATURE_PREVIEW_IMAGE_URL}
                                alt="Memex dashboard preview"
                                className="w-full"
                                loading="lazy"
                            />
                            <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
                                <OverlayBadge isOverMedia>Nov 27</OverlayBadge>
                                <OverlayButton
                                    size="sm"
                                    render={
                                        <a
                                            aria-label="Open image of the Memex dashboard"
                                            href={
                                                SAVE_FEATURE_PREVIEW_IMAGE_URL
                                            }
                                        />
                                    }
                                >
                                    Open image
                                </OverlayButton>
                            </div>
                        </div>
                    </Pattern>

                    <section aria-label="Responsive menu">
                        <ResponsiveMenuExamples />
                    </section>
                    <section aria-label="Responsive select">
                        <ResponsiveSelectExamples />
                    </section>
                </div>
            </div>
        </>
    )
}

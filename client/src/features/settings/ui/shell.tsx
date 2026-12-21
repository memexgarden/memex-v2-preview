import {
    ScrollAreaPrimitive,
    ScrollBar,
} from '@/features/core/ui/coss/scroll-area'
import {
    Breadcrumb,
    BreadcrumbList,
    BreadcrumbItem,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@/features/core/ui/coss/breadcrumb'
import type { ReactNode } from 'react'
import { type SettingsNavGroup, type SettingsPageId } from './navigation'
import { SettingsSearchItem } from './search'
import { SettingsViewLogic, SettingsViewLogicState } from './view-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    Autocomplete,
    AutocompleteEmpty,
    AutocompleteInput,
    AutocompleteItem,
    AutocompleteList,
} from '@/features/core/ui/coss/autocomplete'
import { Button } from '@/features/core/ui/coss/button'
import { DialogHeader } from '@/features/core/ui/coss/dialog'
import { SourceIcon } from '@/features/icons/source-icon'
import { getNativeTitle } from '@/utils/native-title'
import { SETTINGS_PAGE_ICONS, SETTINGS_PAGE_LABELS } from './navigation'
import {
    ChevronLeftIcon,
    ChevronRightIcon,
    SearchIcon,
    XIcon,
} from '@/features/icons'

export interface SettingsShellProps {
    navGroups: SettingsNavGroup[]
    activePage: SettingsPageId
    viewLogic: Pick<
        SettingsViewLogic,
        | 'rootRef'
        | 'searchInputRef'
        | 'contentRef'
        | 'categoryViewportRef'
        | 'handleSearchValueChange'
        | 'setCompactSearchOpen'
        | 'handleSearchBlur'
        | 'scrollCategories'
        | 'setActivePage'
        | 'openSearchResult'
    >
    viewState: Pick<SettingsViewLogicState, 'isCompactSearchOpen'>
    searchQuery: string
    searchResults: SettingsSearchItem[]
    onClose?: () => void
    onPreloadPage?: (page: SettingsPageId) => void
    children: ReactNode
}
export function SettingsShell({
    navGroups,
    activePage,
    viewLogic,
    viewState,
    searchQuery,
    searchResults,
    onClose,
    onPreloadPage,
    children,
}: SettingsShellProps) {
    const { isCompactSearchOpen } = viewState
    const isSearching = searchQuery.trim().length > 0
    const { rootRef, searchInputRef, contentRef, categoryViewportRef } =
        viewLogic
    return (
        <div
            ref={rootRef}
            className="relative flex h-full min-h-0 w-full flex-col overflow-hidden md:flex-row"
        >
            <nav
                aria-label="Settings sections"
                data-compact-search={isCompactSearchOpen}
                className="flex min-h-0 shrink-0 flex-col gap-4 border-b p-4 md:w-60 md:border-r md:border-b-0"
            >
                <Autocomplete
                    inline
                    open
                    autoHighlight="always"
                    keepHighlight
                    mode="none"
                    value={searchQuery}
                    items={isSearching ? searchResults : []}
                    itemToStringValue={(item) => item.title}
                    onValueChange={viewLogic.handleSearchValueChange}
                >
                    <div className="flex items-center gap-2">
                        <AutocompleteInput
                            showClear
                            startAddon={<SearchIcon />}
                            placeholder="Search settings"
                            aria-label="Search settings"
                            ref={searchInputRef ?? undefined}
                            onFocus={() => viewLogic.setCompactSearchOpen(true)}
                            onBlur={() =>
                                viewLogic.handleSearchBlur(searchQuery)
                            }
                        />
                        {onClose && (
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                onClick={onClose}
                                aria-label="Close settings"
                                className="shrink-0 md:hidden"
                            >
                                <XIcon className="shrink-0" />
                            </Button>
                        )}
                    </div>
                    {/* The nav stays laid out under the results, so the results take its exact size whatever their count. */}
                    <div className="relative flex min-h-0 flex-1 flex-col">
                        <ScrollAreaPrimitive.Root
                            className={cn(
                                'group flex size-full min-h-0 flex-1 flex-col',
                                isSearching && 'max-md:hidden md:invisible',
                            )}
                        >
                            <Button
                                aria-label="Scroll settings categories left"
                                variant="outline"
                                size="icon-sm"
                                className="invisible absolute top-1/2 left-0 z-10 -translate-y-1/2 group-data-overflow-x-start:visible md:hidden"
                                onClick={() => viewLogic.scrollCategories(-1)}
                            >
                                <ChevronLeftIcon />
                            </Button>
                            <ScrollAreaPrimitive.Viewport
                                ref={categoryViewportRef}
                                data-slot="scroll-area-viewport"
                                className="h-full min-w-0 flex-1 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background max-md:touch-pan-x max-md:touch-pinch-zoom max-md:overflow-y-hidden!"
                            >
                                <ScrollAreaPrimitive.Content
                                    data-slot="scroll-area-content"
                                    className="max-md:py-1 md:min-w-0!"
                                >
                                    <div className="flex gap-4 md:flex-col">
                                        {navGroups.map((group, index) => (
                                            <div
                                                key={group.heading ?? index}
                                                aria-label={group.heading}
                                                role="group"
                                                className="flex shrink-0 gap-1 md:flex-col"
                                            >
                                                {group.heading && (
                                                    <h3
                                                        aria-hidden="true"
                                                        className="hidden px-2 text-xs font-medium text-muted-foreground md:block"
                                                    >
                                                        {group.heading}
                                                    </h3>
                                                )}
                                                {group.pages.map((page) => (
                                                    <Button
                                                        key={page}
                                                        variant={
                                                            activePage === page
                                                                ? 'secondary'
                                                                : 'ghost'
                                                        }
                                                        aria-current={
                                                            activePage === page
                                                                ? 'page'
                                                                : undefined
                                                        }
                                                        data-active={
                                                            activePage === page
                                                        }
                                                        title={getNativeTitle(
                                                            SETTINGS_PAGE_LABELS[
                                                                page
                                                            ],
                                                        )}
                                                        onMouseEnter={() =>
                                                            onPreloadPage?.(
                                                                page,
                                                            )
                                                        }
                                                        onFocus={() =>
                                                            onPreloadPage?.(
                                                                page,
                                                            )
                                                        }
                                                        onClick={() =>
                                                            viewLogic.setActivePage(
                                                                page,
                                                            )
                                                        }
                                                        className="justify-start"
                                                    >
                                                        <SourceIcon
                                                            icon={
                                                                SETTINGS_PAGE_ICONS[
                                                                    page
                                                                ]
                                                            }
                                                        />
                                                        {
                                                            SETTINGS_PAGE_LABELS[
                                                                page
                                                            ]
                                                        }
                                                    </Button>
                                                ))}
                                            </div>
                                        ))}
                                    </div>
                                </ScrollAreaPrimitive.Content>
                            </ScrollAreaPrimitive.Viewport>
                            <Button
                                aria-label="Scroll settings categories right"
                                variant="outline"
                                size="icon-sm"
                                className="invisible absolute top-1/2 right-0 z-10 -translate-y-1/2 group-data-overflow-x-end:visible md:hidden"
                                onClick={() => viewLogic.scrollCategories(1)}
                            >
                                <ChevronRightIcon />
                            </Button>
                            <ScrollBar className="max-md:hidden" />
                            <ScrollBar
                                orientation="horizontal"
                                className="max-md:hidden"
                            />
                            <ScrollAreaPrimitive.Corner
                                data-slot="scroll-area-corner"
                                className="max-md:hidden"
                            />
                        </ScrollAreaPrimitive.Root>
                        {isSearching && (
                            <div className="flex flex-col max-md:h-64 md:absolute md:inset-0">
                                <AutocompleteList>
                                    {(item: SettingsSearchItem) => (
                                        <AutocompleteItem
                                            key={item.id}
                                            value={item}
                                            onClick={() =>
                                                viewLogic.openSearchResult(item)
                                            }
                                        >
                                            <div className="my-1 flex min-w-0 items-center gap-3">
                                                <SourceIcon
                                                    icon={
                                                        SETTINGS_PAGE_ICONS[
                                                            item.page
                                                        ]
                                                    }
                                                    className="size-4 shrink-0 text-muted-foreground"
                                                />
                                                <div className="flex min-w-0 flex-col">
                                                    <span className="truncate">
                                                        {item.title}
                                                    </span>
                                                    <span className="truncate text-muted-foreground text-xs">
                                                        {
                                                            SETTINGS_PAGE_LABELS[
                                                                item.page
                                                            ]
                                                        }
                                                    </span>
                                                </div>
                                            </div>
                                        </AutocompleteItem>
                                    )}
                                </AutocompleteList>
                                <AutocompleteEmpty className="not-empty:my-4">
                                    No results found
                                </AutocompleteEmpty>
                            </div>
                        )}
                    </div>
                </Autocomplete>
            </nav>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <DialogHeader
                    render={<header />}
                    className="shrink-0 flex-row items-center gap-3 border-b px-4 py-2.5 max-md:hidden pb-2.5! max-sm:pb-2.5"
                >
                    <Breadcrumb
                        aria-label="Settings breadcrumb"
                        className="min-w-0 flex-1"
                    >
                        <BreadcrumbList>
                            <BreadcrumbItem>Settings</BreadcrumbItem>
                            <BreadcrumbSeparator />
                            <BreadcrumbItem className="min-w-0">
                                <BreadcrumbPage className="min-w-0">
                                    <span className="block truncate">
                                        {SETTINGS_PAGE_LABELS[activePage]}
                                    </span>
                                </BreadcrumbPage>
                            </BreadcrumbItem>
                        </BreadcrumbList>
                    </Breadcrumb>
                    {onClose && (
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={onClose}
                            aria-label="Close settings"
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    )}
                </DialogHeader>
                <div
                    className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-stable"
                    ref={contentRef}
                >
                    <div className="mx-auto flex w-full max-w-224 flex-col gap-6 p-6">
                        {children}
                    </div>
                </div>
            </div>
        </div>
    )
}

import { AppearancePage } from '@/features/settings/ui/pages/appearance'
import { useId } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    Card,
    CardFrame,
    CardFrameTitle,
    CardFrameHeader,
    CardFrameAction,
    CardFrameDescription,
} from '@/features/core/ui/coss/card'
import { Separator } from '@/features/core/ui/coss/separator'
import { Switch } from '@/features/core/ui/coss/switch'
import { SettingsShell } from '@/features/settings/ui/shell'
import { X_INTEGRATION_DESCRIPTIONS } from '@/features/settings/ui/constants'
import { KeyboardShortcutInput } from '@/features/settings/ui/keyboard-shortcut-input'
import { SaveTypeRow } from '@/features/settings/ui/pages/save-type-row'
import { BlocklistRow } from '@/features/settings/ui/pages/blocklist-row'
import {
    ActivitySection,
    ValueRow,
} from '@/features/settings/ui/pages/activity-parts'
import { SpeedSection } from '@/features/settings/ui/pages/activity-speed'
import { RecentSearchesSection } from '@/features/settings/ui/pages/activity-recent-searches'
import { Pattern } from './component-patterns'
import { groups, SettingsExamplesLogic } from './component-settings-logic'

function ScrollbarSetting({
    hidden,
    onChange,
}: {
    hidden: boolean
    onChange: (hidden: boolean) => void
}) {
    const id = useId()
    return (
        <CardFrame>
            <CardFrameHeader
                render={<label htmlFor={id} aria-label="Hide scrollbars" />}
            >
                <CardFrameTitle render={<h3 />}>Hide scrollbars</CardFrameTitle>
                <CardFrameDescription>
                    Hide scrollbars everywhere. Scrolling still works.
                </CardFrameDescription>
                <CardFrameAction>
                    <Switch
                        id={id}
                        checked={hidden}
                        onCheckedChange={onChange}
                        aria-label="Hide scrollbars"
                    />
                </CardFrameAction>
            </CardFrameHeader>
        </CardFrame>
    )
}

function SavedItems({ id }: { id: string }) {
    return (
        <ActivitySection id={id} title="Saved items">
            <ValueRow
                title="Items in your library"
                value="40"
                description="Excludes highlights."
            />
            <Separator />
            <ValueRow title="Median per active user" value="10" />
        </ActivitySection>
    )
}

export function SettingsExamples() {
    const { logic, state } = useLogic({
        LogicClass: SettingsExamplesLogic,
        deps: {},
    })
    const appearance = (
        <ScrollbarSetting
            hidden={state.hideScrollbars}
            onChange={logic.setHideScrollbars}
        />
    )
    const integrations = (
        <CardFrame>
            <CardFrameHeader>
                <CardFrameTitle render={<h3 />}>X</CardFrameTitle>
                <CardFrameDescription>
                    Choose what to save from your feed.
                </CardFrameDescription>
            </CardFrameHeader>
            <Card>
                <SaveTypeRow
                    title="Bookmarks"
                    description={X_INTEGRATION_DESCRIPTIONS.bookmark}
                    ariaLabel="Save bookmarks"
                    enabled={state.bookmark}
                    onChange={logic.setBookmark}
                />
                <Separator />
                <SaveTypeRow
                    title="Likes"
                    description={X_INTEGRATION_DESCRIPTIONS.like}
                    ariaLabel="Save likes"
                    enabled={state.like}
                    onChange={logic.setLike}
                />
            </Card>
        </CardFrame>
    )
    const blocklist = (
        <CardFrame>
            <CardFrameHeader>
                <CardFrameTitle render={<h3 />}>Blocklist</CardFrameTitle>
                <CardFrameDescription>
                    Manage blocked websites.
                </CardFrameDescription>
            </CardFrameHeader>
            <Card>
                <BlocklistRow
                    label="Highlight Tooltip"
                    initialValue={state.blocked}
                    onSave={logic.setBlocked}
                    currentUrl="https://example.com/reading"
                    shouldAlwaysShowQuickAddButtons
                />
            </Card>
        </CardFrame>
    )
    const shortcuts = (
        <CardFrame>
            <CardFrameHeader>
                <CardFrameTitle render={<h3 />}>
                    Create highlight
                </CardFrameTitle>
                <CardFrameDescription>
                    Highlight the selected text.
                </CardFrameDescription>
                <CardFrameAction>
                    <KeyboardShortcutInput
                        value={state.shortcut}
                        label="Create highlight"
                        onSave={logic.setShortcut}
                    />
                </CardFrameAction>
            </CardFrameHeader>
        </CardFrame>
    )
    return (
        <div data-catalogue="Settings" className="flex min-w-0 flex-col gap-8">
            <Pattern
                id="settings-preview"
                title="Settings overview"
                parts="SettingsShell"
            >
                <p className="text-sm text-muted-foreground">
                    Explore five settings pages with sample data. Changes stay
                    in this preview.
                </p>
                <Card>
                    <div className="h-112 min-w-0 overflow-hidden">
                        <SettingsShell
                            navGroups={groups}
                            activePage={state.activePage}
                            viewLogic={logic}
                            viewState={state}
                            searchQuery={state.query}
                            searchResults={state.results}
                        >
                            {state.activePage === 'appearance' && (
                                <AppearancePage
                                    logic={logic}
                                    viewLogic={logic}
                                    settings={state.settings}
                                    viewState={state}
                                />
                            )}
                            {state.activePage === 'integrations' &&
                                integrations}
                            {state.activePage === 'shortcuts' && shortcuts}
                            {state.activePage === 'in-page' && blocklist}
                            {state.activePage === 'activity' && (
                                <SavedItems id="preview-saved" />
                            )}
                        </SettingsShell>
                    </div>
                </Card>
            </Pattern>
            <Pattern
                id="pattern-settings"
                title="Settings row"
                parts="CardFrame · Switch"
            >
                {appearance}
            </Pattern>
            <Pattern
                id="settings-save-types"
                title="Grouped switches"
                parts="SaveTypeRow"
            >
                {integrations}
            </Pattern>
            <Pattern
                id="settings-keyboard"
                title="Keyboard shortcut"
                parts="KeyboardShortcutInput · Kbd"
            >
                {shortcuts}
            </Pattern>
            <Pattern
                id="settings-blocklist"
                title="Site exclusions"
                parts="BlocklistRow · LazyTooltip"
            >
                {blocklist}
            </Pattern>
            <Pattern
                id="settings-values"
                title="Read-only values"
                parts="ActivitySection · ValueRow"
            >
                <SavedItems id="library-saved" />
            </Pattern>
            <Pattern
                id="settings-tooltips"
                title="Settings tooltips"
                parts="RecentSearchesSection · LazyTooltip"
            >
                <RecentSearchesSection
                    state={state.activity}
                    onShowMore={logic.showMore}
                />
            </Pattern>
            <Pattern
                id="component-chart"
                title="Activity charts"
                parts="RangeLineChart · BarChart"
            >
                <SpeedSection
                    state={state.activity}
                    onModeChange={logic.setMode}
                    onActionChange={logic.setAction}
                    onPeriodChange={logic.setPeriod}
                />
            </Pattern>
        </div>
    )
}

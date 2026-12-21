import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type {
    FilterSectionKey,
    FilterSidebarGroupKey,
} from './filter-sidebar-model'

export interface SearchFilterFoldingState {
    collapsedGroups: Record<FilterSidebarGroupKey, boolean>
    collapsedSections: Record<FilterSectionKey, boolean>
}

export interface SearchFilterFoldingDependencies {
    initialCollapsedGroups: Record<FilterSidebarGroupKey, boolean>
    initialCollapsedSections: Record<FilterSectionKey, boolean>
}

/**
 * Which filter sidebar groups and sections are folded. It lives apart from the
 * search state so that a fold toggle rerenders only the fold-dependent UI.
 */
export class SearchFilterFoldingLogic extends LogicPlugin<
    SearchFilterFoldingDependencies,
    SearchFilterFoldingState
> {
    constructor(deps: SearchFilterFoldingDependencies) {
        super({
            deps,
            initialState: {
                collapsedGroups: deps.initialCollapsedGroups,
                collapsedSections: deps.initialCollapsedSections,
            },
        })
    }

    toggleSection(section: FilterSectionKey): void {
        this.setState({
            collapsedSections: {
                ...this.state.collapsedSections,
                [section]: !this.state.collapsedSections[section],
            },
        })
    }

    toggleSections(sections: readonly FilterSectionKey[]): void {
        const collapsedSections = { ...this.state.collapsedSections }
        const nextCollapsedState = !sections.every(
            (section) => this.state.collapsedSections[section],
        )

        for (const section of sections) {
            collapsedSections[section] = nextCollapsedState
        }

        this.setState({ collapsedSections })
    }

    toggleGroup(group: FilterSidebarGroupKey): void {
        this.setState({
            collapsedGroups: {
                ...this.state.collapsedGroups,
                [group]: !this.state.collapsedGroups[group],
            },
        })
    }

    setFolding(updates: Partial<SearchFilterFoldingState>): void {
        this.setState(updates)
    }
}

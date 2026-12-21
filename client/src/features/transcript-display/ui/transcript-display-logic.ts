import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { parseTimestamp } from '@app/common/utils/format-time'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import type { TranscriptDisplayProps } from '@/features/transcript-display/ui'

export interface TranscriptDisplayState {
    isFollowAlongActive: boolean
    searchTerm: string
    isExportDropdownOpen: boolean
    selectedSegmentStart: number | null
    selectedSegmentKeys: string[]
    addReferenceState: TaskState
    addReferenceError: string | null
    exportButtonElement: HTMLButtonElement | null
}

export interface TranscriptDisplayDependencies extends TranscriptDisplayProps {}

type ClusteredTranscriptSegment = TranscriptSegment & { start: number }

export class TranscriptDisplayLogic extends Logic<
    { initialInputs: TranscriptDisplayDependencies },
    TranscriptDisplayState
> {
    private lastSearchTermProp = this.currentInputs.searchTerm

    constructor(deps: { initialInputs: TranscriptDisplayDependencies }) {
        const inputs = deps.initialInputs
        super({
            deps,

            initialState: {
                isFollowAlongActive: false,
                searchTerm: inputs.searchTerm ?? '',
                isExportDropdownOpen: false,
                selectedSegmentStart: null,
                selectedSegmentKeys: [],
                addReferenceState: 'pristine',
                addReferenceError: null,
                exportButtonElement: null,
            },
        })
    }

    toggleFollowAlong = () => {
        this.setState({ isFollowAlongActive: !this.state.isFollowAlongActive })
    }

    toggleExportDropdown = () => {
        this.setState({
            isExportDropdownOpen: !this.state.isExportDropdownOpen,
        })
    }

    closeExportDropdown = () => {
        this.setState({ isExportDropdownOpen: false })
    }

    setExportButtonElement = (
        exportButtonElement: HTMLButtonElement | null,
    ) => {
        this.setState({ exportButtonElement })
    }

    private get clusteredTranscript(): ClusteredTranscriptSegment[] {
        return this.getClusteredTranscript(this.currentInputs.transcript)
    }

    getClusteredTranscript(
        transcript: TranscriptSegment[] | null,
    ): ClusteredTranscriptSegment[] {
        return (transcript ?? []).map((segment) => ({
            ...segment,
            start:
                typeof segment.offset === 'string'
                    ? parseTimestamp(segment.offset)
                    : segment.offset,
        }))
    }

    private getCurrentTimeSegmentIndex(
        clustered: ClusteredTranscriptSegment[],
        currentTime: number | undefined,
    ): number {
        if (currentTime === undefined || !clustered.length) return -1

        return clustered.findIndex((seg, i) => {
            const start = seg.start
            const next = clustered[i + 1]
            const end = next ? next.start : Infinity
            return currentTime >= start && currentTime < end
        })
    }

    getActiveSegmentIndex(
        clustered: ClusteredTranscriptSegment[],
        currentTime: number | undefined,
        selectedSegmentStart: number | null,
    ): number {
        if (selectedSegmentStart !== null) {
            const selectedIndex = clustered.findIndex(
                (segment) => segment.start === selectedSegmentStart,
            )

            if (selectedIndex !== -1) {
                return selectedIndex
            }
        }

        return this.getCurrentTimeSegmentIndex(clustered, currentTime)
    }

    getDisplayTranscript({
        clustered,
        showTranscript,
        searchTerm,
        getSegmentSpeakerLabel,
    }: {
        clustered: ClusteredTranscriptSegment[]
        showTranscript: TranscriptDisplayProps['showTranscript']
        searchTerm: string
        getSegmentSpeakerLabel: TranscriptDisplayProps['getSegmentSpeakerLabel']
    }): ClusteredTranscriptSegment[] {
        if (showTranscript !== 'success' || !clustered.length) {
            return []
        }

        let result = clustered
        if (searchTerm.trim()) {
            const lowerSearch = searchTerm.toLowerCase().trim()
            result = clustered.filter((segment) => {
                const speakerLabel = getSegmentSpeakerLabel?.(segment)

                return (
                    segment.text.toLowerCase().includes(lowerSearch) ||
                    speakerLabel?.toLowerCase().includes(lowerSearch) === true
                )
            })
        }

        return result
    }

    /** Scrolls the active segment into the middle of the transcript container. */
    scrollToActiveSegment = (container: HTMLDivElement | null): void => {
        const clusteredTranscript = this.clusteredTranscript
        const activeSegmentIndex = this.getActiveSegmentIndex(
            clusteredTranscript,
            this.currentInputs.currentTime,
            this.state.selectedSegmentStart,
        )
        const displayTranscript = this.getDisplayTranscript({
            clustered: clusteredTranscript,
            showTranscript: this.currentInputs.showTranscript,
            searchTerm: this.searchTerm,
            getSegmentSpeakerLabel: this.currentInputs.getSegmentSpeakerLabel,
        })
        if (activeSegmentIndex !== -1 && container) {
            const activeSegment = clusteredTranscript[activeSegmentIndex]
            const displayIndex = displayTranscript.findIndex(
                (s) => s.offset === activeSegment.offset,
            )
            if (displayIndex !== -1) {
                const elements = container.querySelectorAll('.transcript-item')
                const element = elements[displayIndex] as HTMLElement
                if (element) {
                    const containerHeight = container.offsetHeight
                    const elementTop = element.offsetTop
                    const elementHeight = element.offsetHeight
                    const scrollTo =
                        elementTop - containerHeight / 2 + elementHeight / 2
                    container.scrollTo({
                        top: scrollTo,
                        behavior: 'smooth',
                    })
                }
            }
        }
    }

    jumpToCurrentTime = (container: {
        readonly current: HTMLDivElement | null
    }): void => {
        this.currentInputs.onJumpToCurrentTime?.()
        // Wait for next tick to ensure state/props have propagated and DOM is updated
        setTimeout(() => this.scrollToActiveSegment(container.current), 0)
    }

    updateSearchTerm = (term: string) => {
        this.setState({ searchTerm: term })
        this.currentInputs.onSearchTermChange?.(term)
    }

    protected onInputsChange(previous: TranscriptDisplayDependencies): void {
        const inputs = this.currentInputs
        if (previous.currentTime !== inputs.currentTime) {
            this.clearSelectedSegmentIfCurrentTimeMatches()
        }
        if (previous.searchTerm !== inputs.searchTerm) {
            this.adoptSearchTermInput(inputs.searchTerm)
        }
        if (previous.transcript !== inputs.transcript) {
            this.dropUnavailableSelectedSegments(inputs.transcript)
        }
    }

    private adoptSearchTermInput(searchTerm: string | undefined) {
        if (
            searchTerm === undefined ||
            searchTerm === this.lastSearchTermProp
        ) {
            return
        }

        this.lastSearchTermProp = searchTerm
        if (this.state.searchTerm !== searchTerm) {
            this.setState({ searchTerm })
        }
    }

    selectSegment = (segment: TranscriptSegment & { start?: number }) => {
        const start =
            segment.start ??
            (typeof segment.offset === 'string'
                ? parseTimestamp(segment.offset)
                : segment.offset)
        this.setState({ selectedSegmentStart: start })
        this.currentInputs.onSegmentClick?.(segment)
    }

    /** Seeks, unless the click ended a text selection in the row. */
    handleSegmentClick = (
        row: HTMLElement,
        segment: TranscriptSegment & { start?: number },
    ) => {
        const root = row.getRootNode() as (Document | ShadowRoot) & {
            getSelection?: () => Selection | null
        }
        const selection = root.getSelection?.() ?? window.getSelection()
        if (
            selection != null &&
            !selection.isCollapsed &&
            selection.toString().trim().length > 0
        ) {
            return
        }
        this.selectSegment(segment)
    }

    /** Keyboard activation of the row, as a native button has. */
    handleSegmentKeyDown = (
        event: Pick<KeyboardEvent, 'key' | 'preventDefault'>,
        segment: TranscriptSegment & { start?: number },
    ) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
            return
        }
        event.preventDefault()
        this.selectSegment(segment)
    }

    getSegmentSelectionKey = (segment: TranscriptSegment): string =>
        `${String(segment.offset)}:${segment.text}`

    isSegmentSelected = (
        segment: TranscriptSegment,
        selectedSegmentKeys = this.state.selectedSegmentKeys,
    ): boolean =>
        selectedSegmentKeys.includes(this.getSegmentSelectionKey(segment))

    clearSegmentSelection = () => {
        this.setState({ selectedSegmentKeys: [], isExportDropdownOpen: false })
    }

    toggleSegmentSelection = (segment: TranscriptSegment) => {
        const segmentKey = this.getSegmentSelectionKey(segment)
        const isSelected = this.state.selectedSegmentKeys.includes(segmentKey)

        this.setState({
            selectedSegmentKeys: isSelected
                ? this.state.selectedSegmentKeys.filter(
                      (selectedKey) => selectedKey !== segmentKey,
                  )
                : [...this.state.selectedSegmentKeys, segmentKey],
        })
    }

    private dropUnavailableSelectedSegments(
        transcript: TranscriptSegment[] | null,
    ) {
        const availableSegmentKeys = new Set(
            (transcript ?? []).map(this.getSegmentSelectionKey),
        )
        const selectedSegmentKeys = this.state.selectedSegmentKeys.filter(
            (segmentKey) => availableSegmentKeys.has(segmentKey),
        )

        if (
            selectedSegmentKeys.length !== this.state.selectedSegmentKeys.length
        ) {
            this.setState({ selectedSegmentKeys })
        }
    }

    addSegmentsAsReference = async (segment: TranscriptSegment) => {
        const addReference = (async () => {
            const selectedSegmentKeys = new Set(this.state.selectedSegmentKeys)
            selectedSegmentKeys.add(this.getSegmentSelectionKey(segment))

            const segments = (this.currentInputs.transcript ?? []).filter(
                (transcriptSegment) =>
                    selectedSegmentKeys.has(
                        this.getSegmentSelectionKey(transcriptSegment),
                    ),
            )

            await this.currentInputs.onAddSegmentsAsReference?.(segments)
        })()
        await this.executeTask('addReference', async () => {
            await addReference
        })
        await addReference
    }

    private clearSelectedSegmentIfCurrentTimeMatches() {
        const { selectedSegmentStart } = this.state
        if (selectedSegmentStart === null) {
            return
        }

        const clustered = this.clusteredTranscript
        const currentTimeSegment =
            clustered[
                this.getCurrentTimeSegmentIndex(
                    clustered,
                    this.currentInputs.currentTime,
                )
            ]

        if (currentTimeSegment?.start === selectedSegmentStart) {
            this.setState({ selectedSegmentStart: null })
        }
    }

    get searchTerm(): string {
        return this.state.searchTerm
    }

    get isLoadingTranscript(): boolean {
        return (
            this.currentInputs.showTranscript === 'pristine' ||
            this.currentInputs.showTranscript === 'running'
        )
    }
}

import { Logic } from '@app/common/features/core/logic/logic'

const clusters: Record<string, [string, string]> = {
    'Button, Group': [
        'Buttons and groups',
        'Tooltip TooltipTrigger TooltipPopup',
    ],
    'Badge, Alert, Empty, Spinner, Skeleton, Typography': [
        'Status and feedback',
        'Toast AlertTitle AlertDescription',
    ],
    'Input, Textarea, InputGroup, Select, Checkbox, RadioGroup': [
        'Inputs and selection',
        'InputGroupAddon InputGroupInput RadioGroupItem SelectItem SelectContent SelectTrigger SelectValue',
    ],
    'Field, Fieldset, Form': [
        'Forms and fields',
        'FieldLabel FieldDescription FieldError FieldsetLegend',
    ],
    'Card, List, Table': [
        'Cards and tables',
        'CardTitle CardDescription CardHeader CardPanel CardAction CardFooter TableRow TableBody TableCaption TableCell TableHead TableHeader',
    ],
    'Menu, Collapsible, Dialog, Popover': [
        'Menus and overlays',
        'CollapsibleContent CollapsibleTrigger MenuGroup MenuGroupLabel MenuItem MenuSeparator MenuPopup MenuTrigger PopoverTrigger PopoverPopup PopoverTitle PopoverDescription DialogClose DialogPopup DialogTrigger DialogTitle DialogHeader DialogPanel DialogFooter DialogDescription',
    ],
    'Settings fields': ['Settings fields', 'Switch Notifications Label'],
    Tabs: ['Tabs', 'TabsList TabsTab TabsPanel'],
    'Activity charts': [
        'Activity charts',
        'Chart BarChart RangeLineChart SpeedSection SearchSpeed Distribution',
    ],
    Tree: ['Tree', 'TreeGroup TreeItem TreeItemExpander'],
    'Drop zone': ['Drop zone', 'DropZone FileDrop Upload DragAndDrop'],
    Tile: ['Tile', 'tileVariants LandingTile FeatureTile'],
    'Feature title': [
        'Feature title',
        'FeatureTitle featureTitleVariants LandingHeading PricingTitle',
    ],
    'Responsive menu': [
        'Responsive menu',
        'MenuCheckboxItem MenuGroup MenuGroupLabel MenuItem MenuPopup MenuSeparator MenuSub MenuSubPopup MenuSubTrigger MenuTrigger',
    ],
    'Responsive select': [
        'Responsive select',
        'SelectItem SelectPopup SelectTrigger SelectValue GlassButton GlassGroup GlassSelectButton',
    ],
    'Error history': [
        'Error history',
        'Frame FrameHeader FramePanel FrameTitle',
    ],
    Audio: ['Audio', 'Waveform LiveWaveform AudioPlayer'],
    'Dialog and sheet': [
        'Dialog and sheet',
        'DialogTitle DialogPopup DialogHeader DialogDescription DialogPanel DialogFooter',
    ],
    'Settings overview': [
        'Settings overview',
        'Appearance AppearancePage HighlightColors DateFormat Integrations Shortcuts Blocklist',
    ],
    'Site exclusions': ['Site exclusions', 'Blocklist Tooltip'],
    'Settings tooltips': ['Settings tooltips', 'RecentSearches'],
    'Settings row': [
        'Settings row',
        'CardFrameHeader CardFrameTitle CardFrameDescription CardFrameAction',
    ],
    Notification: ['Notification', 'AlertTitle AlertDescription'],
    'Content states': ['Content states', 'Empty Loading Error'],
    Chat: [
        'Chat',
        'Conversation ThreadTimeline TimelineMessageRow ChatMarkdown Composer',
    ],
    Form: ['Form', 'FieldLabel FieldDescription FieldError Toast'],
}

export type Destination = {
    id: string
    group: string
    title: string
    terms: string[]
}
export type SearchResult = Destination & { detail: string }
type Group = { title: string; items: Destination[] }
type State = {
    groups: Group[]
    query: string
    results: SearchResult[]
    searching: boolean
    active?: Destination
}
type Deps = { initialInputs: { setOpenMobile: (open: boolean) => void } }

function normalize(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function indexSection(section: HTMLElement, group: string): Destination {
    const label = section.getAttribute('aria-label')!
    const [title, aliases] = clusters[label] ?? [label, '']
    section.id ||=
        'component-' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    const terms = [
        ...label.split(', '),
        ...(section.dataset.parts ?? '').split(' · '),
        ...aliases.split(' '),
    ]
    return { id: section.id, group, title, terms }
}

export class ComponentLibraryNavLogic extends Logic<Deps, State> {
    private sections: HTMLElement[] = []
    private entries: Destination[] = []
    private frame = 0
    private toolbar: HTMLElement | null = null

    constructor(deps: Deps) {
        super({
            deps,
            initialState: {
                groups: [],
                searching: false,
                query: '',
                results: [],
            },
        })
    }

    // Shared gallery sections come from the template. Index their accessible
    // names so new examples appear without copying the template's render tree.
    mount = (root: HTMLDivElement | null) => {
        window.removeEventListener('scroll', this.track)
        window.removeEventListener('hashchange', this.reveal)
        window.removeEventListener('resize', this.track)
        cancelAnimationFrame(this.frame)
        if (!root) return
        this.toolbar = root.querySelector('[data-catalogue-toolbar]')
        this.sections = []
        const groups = Array.from(
            root.querySelectorAll<HTMLElement>('[data-catalogue]'),
            (container) => {
                const title = container.dataset.catalogue!
                const sections = Array.from(
                    container.querySelectorAll<HTMLElement>(
                        ':scope > [aria-label]',
                    ),
                )
                // The group heading belongs to its first example during scrolling.
                if (sections.length)
                    this.sections.push(container, ...sections.slice(1))
                return {
                    title,
                    items: sections.map((section) =>
                        indexSection(section, title),
                    ),
                }
            },
        )
        this.entries = groups.flatMap((group) => group.items)
        this.setState({ groups })
        window.addEventListener('scroll', this.track, { passive: true })
        window.addEventListener('resize', this.track)
        window.addEventListener('hashchange', this.reveal)
        this.frame = requestAnimationFrame(this.reveal)
    }

    private reveal = () => {
        const id = window.location.hash.slice(1)
        if (
            id === 'controls' ||
            id === 'patterns' ||
            this.entries.some((entry) => entry.id === id)
        ) {
            const target = document.getElementById(id)
            if (target)
                window.scrollBy(
                    0,
                    target.getBoundingClientRect().top - this.offset,
                )
        }
        this.track()
    }

    private get offset() {
        return (this.toolbar?.offsetHeight ?? 0) + 16
    }

    private track = () => {
        const threshold = this.offset + 8
        let index = 0
        while (
            index + 1 < this.sections.length &&
            this.sections[index + 1].getBoundingClientRect().top <= threshold
        )
            index++
        // Several short examples can share the last viewport.
        if (
            window.scrollY + window.innerHeight >=
            document.documentElement.scrollHeight - 1
        ) {
            const selected = this.entries.findIndex(
                (item) => '#' + item.id === window.location.hash,
            )
            index = selected >= index ? selected : this.entries.length - 1
        }
        const active = this.entries[index]
        if (!active) return
        if (active === this.state.active) return
        this.setState({ active })
    }

    // The mobile sheet and the unfiltered menu can mount after navigation.
    revealActiveLink = (link: HTMLAnchorElement | null) => {
        const viewport = link?.closest<HTMLElement>(
            '[data-slot="scroll-area-viewport"]',
        )
        if (!link || !viewport) return
        const box = link.getBoundingClientRect()
        const bounds = viewport.getBoundingClientRect()
        if (box.bottom > bounds.bottom || box.top < bounds.top)
            viewport.scrollTop += box.top - bounds.top - bounds.height / 2
    }

    search = (query: string) => {
        const key = normalize(query)
        const results: SearchResult[] = []
        if (key) {
            for (const item of this.entries) {
                const match =
                    item.terms.find((term) => normalize(term) === key) ??
                    item.terms.find((term) => normalize(term).includes(key))
                const byName = normalize(item.title).includes(key)
                if (!match && !byName && !normalize(item.group).includes(key))
                    continue
                const detail =
                    match && !byName ? item.group + ' · ' + match : item.group
                const result = { ...item, detail }
                if (normalize(item.title) === key) results.unshift(result)
                else results.push(result)
            }
        }
        this.setState({ query, searching: Boolean(query.trim()), results })
    }

    jump = (item: Destination) => {
        this.currentInputs.setOpenMobile(false)
        this.search('')
        cancelAnimationFrame(this.frame)
        this.frame = requestAnimationFrame(() => {
            window.location.hash = item.id
            this.reveal()
        })
    }

    follow = (
        event: React.MouseEvent<HTMLAnchorElement>,
        item: Destination,
    ) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
            return
        event.preventDefault()
        this.jump(item)
    }
}

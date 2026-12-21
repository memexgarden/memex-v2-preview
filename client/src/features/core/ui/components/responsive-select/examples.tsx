import { EllipsisIcon } from '@/features/icons'
import {
    GlassButton,
    GlassGroup,
} from '@/features/core/ui/project-registry/overlay-button/glass'
import { GlassSelectButton } from '@/features/core/ui/project-registry/overlay-button/glass-select-button'
import {
    Menu,
    MenuTrigger,
    MenuPopup,
    MenuCheckboxItem,
} from '../responsive-menu'
import {
    Card,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import {
    Select,
    SelectTrigger,
    SelectValue,
    SelectPopup,
    SelectItem,
} from './index'

const options = { recent: 'Recent', title: 'Title' }

export function ResponsiveSelectExamples() {
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h2>Responsive select</h2>
                </CardTitle>
            </CardHeader>
            <CardPanel>
                <Select items={options} defaultValue="recent">
                    <SelectTrigger aria-label="Sort by" className="w-fit">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectPopup aria-label="Sort by">
                        <SelectItem value="recent">Recent</SelectItem>
                        <SelectItem value="title">Title</SelectItem>
                    </SelectPopup>
                </Select>
                <div className="mt-6 flex flex-wrap items-center gap-2">
                    <GlassGroup>
                        <span className="shrink-0 text-sm">Sort by</span>
                        <Select isMobile items={options} defaultValue="recent">
                            <SelectTrigger
                                aria-label="Glass sort order"
                                mobileRender={
                                    <GlassSelectButton className="w-fit" />
                                }
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectPopup aria-label="Sort order">
                                <SelectItem value="recent">Recent</SelectItem>
                                <SelectItem value="title">Title</SelectItem>
                            </SelectPopup>
                        </Select>
                    </GlassGroup>
                    <Menu>
                        <MenuTrigger
                            aria-label="Display options"
                            render={<GlassButton size="top-bar" />}
                        >
                            <EllipsisIcon />
                        </MenuTrigger>
                        <MenuPopup aria-label="Display options">
                            <MenuCheckboxItem defaultChecked>
                                Show previews
                            </MenuCheckboxItem>
                        </MenuPopup>
                    </Menu>
                </div>
            </CardPanel>
        </Card>
    )
}

import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import {
    Menu,
    MenuTrigger,
    MenuPopup,
    MenuCheckboxItem,
    MenuGroup,
    MenuGroupLabel,
    MenuItem,
    MenuSeparator,
    MenuSub,
    MenuSubTrigger,
    MenuSubPopup,
} from './index'

export function ResponsiveMenuExamples() {
    return (
        <Card>
            <CardHeader>
                <CardTitle>
                    <h2>Responsive menu</h2>
                </CardTitle>
            </CardHeader>
            <CardPanel>
                <Menu>
                    <MenuTrigger render={<Button variant="outline" />}>
                        View options
                    </MenuTrigger>
                    <MenuPopup aria-label="View options">
                        <MenuGroup>
                            <MenuGroupLabel>Display</MenuGroupLabel>
                            <MenuCheckboxItem defaultChecked>
                                Show previews
                            </MenuCheckboxItem>
                        </MenuGroup>
                        <MenuSeparator />
                        <MenuSub>
                            <MenuSubTrigger>Sort</MenuSubTrigger>
                            <MenuSubPopup>
                                <MenuItem>Newest first</MenuItem>
                                <MenuItem>Oldest first</MenuItem>
                            </MenuSubPopup>
                        </MenuSub>
                    </MenuPopup>
                </Menu>
            </CardPanel>
        </Card>
    )
}

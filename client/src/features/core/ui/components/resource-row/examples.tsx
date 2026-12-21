import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import {
    Tree,
    TreeGroup,
    TreeItem,
    TreeItemExpander,
} from '@/features/core/ui/project-registry/tree/tree'

/** The `/components` gallery section for `Tree`, the part under every resource picker. */
export function TreeExamples() {
    return (
        <section aria-label="Tree">
            <Card>
                <CardHeader>
                    <CardTitle>
                        <h2>Tree</h2>
                    </CardTitle>
                    <CardDescription>
                        A flat tree of rows. Each row gets its depth for the
                        indent and for aria-level, so a virtualized list can
                        render only some rows. A selected row uses the secondary
                        Button look. TreeGroup holds content under a row at the
                        indent of its depth.
                    </CardDescription>
                </CardHeader>
                <CardPanel>
                    <Tree aria-label="Tree example">
                        <TreeItem depth={0} aria-expanded>
                            <TreeItemExpander
                                expanded
                                label="folder marketing"
                                onToggle={() => undefined}
                            />
                            marketing
                        </TreeItem>
                        <TreeItem depth={1} selected aria-selected>
                            toWrite
                        </TreeItem>
                        <TreeItem depth={1}>toTweet</TreeItem>
                        <TreeGroup depth={2}>
                            <div>Content under a row</div>
                        </TreeGroup>
                        <TreeItem depth={0}>
                            inspiration
                            <Button
                                variant="ghost"
                                size="xs"
                                className="ml-auto"
                            >
                                Action
                            </Button>
                        </TreeItem>
                    </Tree>
                </CardPanel>
            </Card>
        </section>
    )
}

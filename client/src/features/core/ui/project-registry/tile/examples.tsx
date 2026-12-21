import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'

export function TileExamples() {
    return (
        <section aria-label="Tile">
            <Card>
                <CardHeader>
                    <CardTitle render={<h3 />}>Tile</CardTitle>
                    <CardDescription>
                        Soft muted surface for landing feature tiles and callout
                        panels, without borders or shadows. Supports default and
                        compact padding sizes, and a container size whose
                        padding follows its @container parent.
                    </CardDescription>
                </CardHeader>
                <CardPanel className="flex flex-col gap-6">
                    <div className="grid gap-4 md:grid-cols-2">
                        <Tile className="flex flex-col">
                            <h4 className="font-heading text-xl font-medium tracking-tight">
                                Default tile
                            </h4>
                            <p className="text-pretty text-muted-foreground">
                                Standard landing tile padding for feature
                                highlights and comparisons.
                            </p>
                        </Tile>
                        <Tile size="compact" className="flex flex-col">
                            <div className="rounded-2xl bg-background p-4 text-center shadow-sm">
                                <p className="font-medium">
                                    Compact tile wrapper
                                </p>
                            </div>
                            <p className="text-sm text-muted-foreground">
                                Tighter mobile padding for framed quotes and
                                callouts.
                            </p>
                        </Tile>
                    </div>
                    <div className="@container">
                        <Tile size="container" className="flex flex-col">
                            <h4 className="font-heading text-xl font-medium tracking-tight">
                                Container tile
                            </h4>
                            <p className="text-pretty text-muted-foreground">
                                Padding steps up when the surrounding container
                                is wide, not the window.
                            </p>
                        </Tile>
                    </div>
                </CardPanel>
            </Card>
        </section>
    )
}

import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { FeatureTitle } from '@/features/core/ui/project-registry/feature-title/feature-title'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'

export function FeatureTitleExamples() {
    return (
        <section aria-label="Feature title">
            <Card>
                <CardHeader>
                    <CardTitle render={<h3 />}>Feature title</CardTitle>
                    <CardDescription>
                        Display heading for landing tiles and pricing cards. The
                        default size titles a tile; the large size steps up on
                        wider screens for a card that carries a price.
                    </CardDescription>
                </CardHeader>
                <CardPanel className="grid gap-4 md:grid-cols-2">
                    <Tile>
                        <FeatureTitle level="h4">We host</FeatureTitle>
                        <p className="mt-3 text-pretty text-muted-foreground">
                            Default size inside a Tile.
                        </p>
                    </Tile>
                    <Card>
                        <CardPanel>
                            <FeatureTitle size="lg" level="h4">
                                Personalised onboarding
                            </FeatureTitle>
                            <p className="mt-4 text-pretty text-muted-foreground">
                                Large size inside a pricing Card.
                            </p>
                        </CardPanel>
                    </Card>
                </CardPanel>
            </Card>
        </section>
    )
}

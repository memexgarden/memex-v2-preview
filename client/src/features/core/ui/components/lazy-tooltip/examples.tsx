import { Button } from '@/features/core/ui/coss/button'
import {
    Card,
    CardDescription,
    CardHeader,
    CardPanel,
    CardTitle,
} from '@/features/core/ui/coss/card'
import { LazyTooltip } from './index'
import { InfoIcon } from '@/features/icons'

/** The `/components` gallery section for `LazyTooltip`. */
export function LazyTooltipExamples() {
    return (
        <section aria-label="LazyTooltip">
            <Card>
                <CardHeader>
                    <CardTitle>
                        <h2>LazyTooltip</h2>
                    </CardTitle>
                    <CardDescription>
                        A tooltip that mounts on the first hover or keyboard
                        focus of its trigger. Use it for each tooltip that is
                        not controlled.
                    </CardDescription>
                </CardHeader>
                <CardPanel>
                    <div className="flex flex-wrap items-center gap-2">
                        <LazyTooltip
                            content="A short help text, on hover and on focus."
                            render={
                                <Button
                                    variant="ghost"
                                    size="icon-xs"
                                    aria-label="A short help text, on hover and on focus."
                                />
                            }
                        >
                            <InfoIcon />
                        </LazyTooltip>
                        <LazyTooltip
                            content="Opens above the trigger."
                            placement="top"
                            offset={4}
                            render={<Button variant="outline" />}
                        >
                            Above
                        </LazyTooltip>
                        <LazyTooltip
                            content="Opens after one second."
                            delay={1000}
                            render={<Button variant="outline" />}
                        >
                            Long delay
                        </LazyTooltip>
                    </div>
                </CardPanel>
            </Card>
        </section>
    )
}

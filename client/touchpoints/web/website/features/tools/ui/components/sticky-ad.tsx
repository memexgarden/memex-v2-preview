import { Button } from '@/features/core/ui/coss/button'
import { Badge } from '@/features/core/ui/coss/badge'
import { Card, CardPanel } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'
export const StickyAd: FC = () => {
    return (
        <aside
            className={cn(
                'w-75 sticky top-25 h-fit hidden xl:block',
                undefined,
            )}
        >
            <Card>
                <CardPanel>
                    <div className="flex flex-col gap-6">
                        <Badge className="whitespace-normal w-fit">
                            Sponsor
                        </Badge>
                        <h3 className={cn('wrap-normal m-0', undefined)}>
                            Looking for better tax management?
                        </h3>
                        <p className={cn('wrap-normal m-0', undefined)}>
                            Automate your tax reporting and save hours of manual
                            work with taxing.app
                        </p>
                        <Button
                            variant="link"
                            render={
                                <a
                                    href={'https://taxing.app'}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label="Try taxing.app"
                                />
                            }
                            className={cn('', undefined)}
                        >
                            Try taxing.app
                        </Button>
                    </div>
                </CardPanel>
            </Card>
        </aside>
    )
}

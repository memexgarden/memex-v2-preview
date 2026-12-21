import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Card, CardFooter, CardPanel } from '@/features/core/ui/coss/card'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ChevronRightIcon } from '@/features/icons'
import type { SkillMetadata } from '../types'

export const getSkillPath = (skillId: string) => `/skills/${skillId}`

export interface SkillCardProps {
    skill: SkillMetadata
    wide?: boolean
    tagsBelowDescription?: boolean
    onInstall: (skillId: string) => void
}

export function SkillCard({
    skill,
    wide,
    tagsBelowDescription,
    onInstall,
}: SkillCardProps) {
    return (
        <Card
            className={cn(
                'min-w-0 justify-between',
                wide ? 'min-h-49' : 'min-h-59',
            )}
        >
            <CardPanel className="min-w-0">
                <Button
                    variant="link"
                    render={
                        <a
                            href={getSkillPath(skill.id)}
                            rel="noopener noreferrer"
                            aria-label={skill.title}
                        />
                    }
                    className={cn('', undefined)}
                >
                    {skill.title}
                </Button>
                <span
                    className={cn('wrap-normal mt-3 mr-0 mb-0 ml-0', undefined)}
                >
                    {skill.description}
                </span>
                {tagsBelowDescription ? (
                    <div
                        aria-label={`${skill.title} workflow tags`}
                        className={cn(
                            cn('mt-4', undefined),
                            cn('flex min-w-0 flex-wrap gap-2', undefined),
                        )}
                    >
                        {skill.tags.map((tag) => (
                            <Badge
                                key={tag}
                                className={cn(
                                    'whitespace-normal inline-flex items-center min-h-6.5',
                                    undefined,
                                )}
                            >
                                {tag}
                            </Badge>
                        ))}
                    </div>
                ) : null}
            </CardPanel>
            <CardFooter
                className={cn(
                    'flex-nowrap flex items-end justify-between max-sm:items-start max-sm:flex-col',
                    undefined,
                )}
            >
                {tagsBelowDescription ? null : (
                    <div
                        aria-label={`${skill.title} workflow tags`}
                        className="flex min-w-0 flex-wrap gap-2 max-sm:mb-4 sm:mr-4"
                    >
                        {skill.tags.map((tag) => (
                            <Badge
                                key={tag}
                                className={cn(
                                    'whitespace-normal inline-flex items-center min-h-6.5',
                                    undefined,
                                )}
                            >
                                {tag}
                            </Badge>
                        ))}
                    </div>
                )}
                <Button
                    onClick={() => onInstall(skill.id)}
                    variant={'default'}
                    size={'sm'}
                >
                    <ChevronRightIcon className="shrink-0" />
                    {'Install skill'}
                </Button>
            </CardFooter>
        </Card>
    )
}

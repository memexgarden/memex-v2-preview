import type { FC } from 'react'
import { ComparisonTool, ComparisonToolLocale } from '../../types'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Card } from '@/features/core/ui/coss/card'
import { CheckIcon, PlusIcon, StarIcon, XIcon } from '@/features/icons'

interface Props {
    tool: ComparisonTool
    lang: 'en' | 'de'
}
export const ToolComparisonBlock: FC<Props> = ({ tool, lang }) => {
    const content: ComparisonToolLocale = tool.locales[lang] || tool.locales.en
    const renderStars = (rating: number) => {
        return (
            <div className={'flex gap-0.5'}>
                {[1, 2, 3, 4, 5].map((star) => (
                    <StarIcon
                        key={star}
                        className="size-4"
                        fill={star <= rating ? 'currentColor' : 'none'}
                    />
                ))}
            </div>
        )
    }
    return (
        <Card id={tool.id} className={'block mb-12'}>
            <div
                className={
                    'flex justify-between items-start flex-col mb-6 pb-4 flex-wrap gap-4'
                }
            >
                <h3 className={'m-0'}>{content.title}</h3>
                <div className={'flex gap-6 flex-wrap'}>
                    <div className={'flex flex-col gap-1.5'}>
                        <span className={''}>
                            {lang === 'de'
                                ? 'Nutzerfreundlichkeit'
                                : 'User Friendliness'}
                        </span>
                        {renderStars(tool.userFriendliness)}
                    </div>
                    {tool.ratings.map((r, i) => (
                        <div key={i} className={'flex flex-col gap-1.5'}>
                            <span className={''}>{r.source}</span>
                            <span className={''}>{r.rating}</span>
                        </div>
                    ))}
                </div>
            </div>

            <div className={'grid grid-cols-2 gap-8'}>
                <div className={'flex flex-col gap-2'}>
                    <h4 className={'m-0'}>
                        {lang === 'de' ? 'Features' : 'Features'}
                    </h4>
                    <ul className={'p-0 m-0 flex flex-col gap-1.5'}>
                        {content.features.map((f, i) => (
                            <li
                                key={i}
                                className={'flex items-start gap-2 p-0'}
                            >
                                <CheckIcon className="shrink-0" />
                                {f}
                            </li>
                        ))}
                    </ul>
                </div>

                <div className={'flex flex-col gap-2'}>
                    <h4 className={'m-0'}>
                        {lang === 'de'
                            ? 'Wer ist die Zielgruppe?'
                            : 'Target Group'}
                    </h4>
                    <p className={'m-0'}>{content.targetGroup}</p>
                </div>

                <div className={'flex flex-col gap-2'}>
                    <h4 className={'m-0'}>
                        {lang === 'de' ? 'Vorteile' : 'Advantages'}
                    </h4>
                    <ul className={'p-0 m-0 flex flex-col gap-1.5'}>
                        {content.advantages.map((a, i) => (
                            <li
                                key={i}
                                className={'flex items-start gap-2 p-0'}
                            >
                                <PlusIcon className="shrink-0" />
                                {a}
                            </li>
                        ))}
                    </ul>
                </div>

                <div className={'flex flex-col gap-2'}>
                    <h4 className={'m-0'}>
                        {lang === 'de' ? 'Was wird bemängelt' : 'Disadvantages'}
                    </h4>
                    <ul className={'p-0 m-0 flex flex-col gap-1.5'}>
                        {content.disadvantages.map((d, i) => (
                            <li
                                key={i}
                                className={'flex items-start gap-2 p-0'}
                            >
                                <XIcon className="shrink-0" />
                                {d}
                            </li>
                        ))}
                    </ul>
                </div>

                <div className={'flex flex-col gap-2'}>
                    <h4 className={'m-0'}>
                        {lang === 'de' ? 'Preise' : 'Pricing'}
                    </h4>
                    <p className={'m-0'}>{content.pricing}</p>
                </div>
            </div>
        </Card>
    )
}

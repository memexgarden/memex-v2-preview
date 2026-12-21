import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'

interface TutorialSectionPreviewItem {
    id: string
    title: string
    steps: Array<{
        id: string
        text: string
        subtext?: string
    }>
}

interface TutorialSectionsPreviewProps {
    eyebrow: string
    title: string
    description: string
    sections: TutorialSectionPreviewItem[]
}

export const TutorialSectionsPreview: FC<TutorialSectionsPreviewProps> = ({
    eyebrow,
    title,
    description,
    sections,
}) => (
    <section className={'py-8 px-6'}>
        <div className={'max-w-3xl mx-auto mb-10'}>
            <p>{eyebrow}</p>
            <h2>{title}</h2>
            <p>{description}</p>
        </div>
        <div
            className={
                'max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-3 gap-6'
            }
        >
            {sections.map((section) => {
                const leadStep = section.steps[0]

                return (
                    <article key={section.id}>
                        <h3>{section.title.replaceAll('\n', ' ')}</h3>
                        {leadStep ? (
                            <>
                                <p>{leadStep.text}</p>
                                {leadStep.subtext ? (
                                    <p>{leadStep.subtext}</p>
                                ) : null}
                            </>
                        ) : (
                            <p>
                                Explore this part of the workflow after the page
                                finishes loading.
                            </p>
                        )}
                    </article>
                )
            })}
        </div>
    </section>
)

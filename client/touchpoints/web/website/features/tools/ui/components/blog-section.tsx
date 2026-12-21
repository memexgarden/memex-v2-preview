import { Card, CardPanel } from '@/features/core/ui/coss/card'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/features/core/ui/coss/table'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { FC } from 'react'
import { ContentBlock, MultilingualText, SupportedLanguage } from '../../types'
interface Props {
    content: ContentBlock[]
    lang: SupportedLanguage
}
type FeatureHeadingBlock =
    | Extract<
          ContentBlock,
          {
              type: 'h1'
          }
      >
    | Extract<
          ContentBlock,
          {
              type: 'h2'
          }
      >
type FeatureContentSection = {
    heading: FeatureHeadingBlock
    body: ContentBlock[]
}
const getText = (text: MultilingualText | undefined, lang: SupportedLanguage) =>
    text?.[lang] || text?.en || ''
const isFeatureHeading = (block: ContentBlock): block is FeatureHeadingBlock =>
    block.type === 'h1' || block.type === 'h2'
const splitFeatureContent = (content: ContentBlock[]) => {
    const intro: ContentBlock[] = []
    const sections: FeatureContentSection[] = []
    for (const block of content) {
        if (isFeatureHeading(block)) {
            sections.push({
                heading: block,
                body: [],
            })
            continue
        }
        const currentSection = sections[sections.length - 1]
        if (currentSection) {
            currentSection.body.push(block)
        } else {
            intro.push(block)
        }
    }
    return {
        intro,
        sections,
    }
}
const getFeatureCardColumnSpan = (index: number, total: number) => {
    if (total === 1) {
        return 6
    }
    if (total === 2) {
        return 3
    }
    if (index === 0) {
        return 4
    }
    if (index === 1) {
        return 2
    }
    if (total % 2 === 1 && index === total - 1) {
        return 6
    }
    return 3
}
const FEATURE_CARD_SPAN_CLASSES: Record<number, string> = {
    2: 'md:col-span-2',
    3: 'md:col-span-3',
    4: 'md:col-span-4',
    6: 'md:col-span-6',
}
export const BlogSection: FC<Props> = ({ content, lang }) => {
    const { intro, sections } = splitFeatureContent(content)
    const renderBlock = (block: ContentBlock, index: number) => {
        switch (block.type) {
            case 'h1':
            case 'h2': {
                const text = getText(block.text, lang)
                return (
                    <h2
                        key={index}
                        className="mt-12 mb-6 font-heading text-3xl font-semibold text-foreground"
                    >
                        {text}
                    </h2>
                )
            }
            case 'h3': {
                const text = getText(block.text, lang)
                return (
                    <h3
                        key={index}
                        className="mt-12 mb-6 font-heading text-2xl font-semibold text-foreground first:mt-0"
                    >
                        {text}
                    </h3>
                )
            }
            case 'h4': {
                const text = getText(block.text, lang)
                return (
                    <h4
                        key={index}
                        className="mt-12 mb-6 font-heading text-xl font-semibold text-foreground first:mt-0"
                    >
                        {text}
                    </h4>
                )
            }
            case 'paragraph': {
                const text = getText(block.text, lang)
                return (
                    <p
                        key={index}
                        className="mb-6 last:mb-0"
                        dangerouslySetInnerHTML={{
                            __html: text,
                        }}
                    />
                )
            }
            case 'table':
                return (
                    <Card key={index} className="my-10 overflow-hidden">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    {block.headers.map((h, i) => (
                                        <TableHead key={i}>
                                            {h[lang] || h.en}
                                        </TableHead>
                                    ))}
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {block.rows.map((row, i) => (
                                    <TableRow key={i}>
                                        {row.map((cell, j) => (
                                            <TableCell
                                                key={j}
                                                dangerouslySetInnerHTML={{
                                                    __html:
                                                        cell[lang] ||
                                                        cell.en ||
                                                        '',
                                                }}
                                            />
                                        ))}
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </Card>
                )
            default:
                return null
        }
    }
    return (
        <div className="w-full text-lg leading-8 text-muted-foreground">
            {intro.length > 0 ? (
                <div className="mb-12 w-full">
                    {intro.map((block, index) => renderBlock(block, index))}
                </div>
            ) : null}
            {sections.length > 0 ? (
                <div className="grid w-full grid-cols-1 gap-6 md:grid-cols-6">
                    {sections.map((section, index) => (
                        <Card
                            key={`${getText(section.heading.text, lang)}-${index}`}
                            render={<article />}
                            className={cn(
                                'min-w-0 md:min-h-60',
                                FEATURE_CARD_SPAN_CLASSES[
                                    getFeatureCardColumnSpan(
                                        index,
                                        sections.length,
                                    )
                                ],
                            )}
                        >
                            <CardPanel>
                                <h2 className="mb-4 font-heading text-2xl font-semibold text-foreground md:text-3xl">
                                    {getText(section.heading.text, lang)}
                                </h2>
                                <div>
                                    {section.body.map((block, bodyIndex) =>
                                        renderBlock(block, bodyIndex),
                                    )}
                                </div>
                            </CardPanel>
                        </Card>
                    ))}
                </div>
            ) : null}
        </div>
    )
}

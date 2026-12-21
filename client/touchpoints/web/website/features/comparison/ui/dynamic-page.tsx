import type { FC } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { ComparisonPageWrapper } from './components/page-wrapper'
import pagesData from '../pages.json'
import toolsData from '../tools.json'
import { ComparisonTool, ComparisonPageConfig } from '../types'
interface Props {
    config?: ComparisonPageConfig
}
export const DynamicComparisonPage: FC<Props> = ({ config: propConfig }) => {
    const { slug } = useParams<{
        slug: string
    }>()
    const pages = pagesData.pages as ComparisonPageConfig[]
    const tools = toolsData.tools as ComparisonTool[]
    const pageConfig = propConfig || pages.find((p) => p.slug === slug)
    if (!pageConfig) {
        return <Navigate to="/" replace />
    }
    const alternatives = pageConfig.alternativeIds
        .map((id) => tools.find((t) => t.id === id))
        .filter((t): t is ComparisonTool => !!t)
    return (
        <ComparisonPageWrapper
            config={pageConfig}
            alternatives={alternatives}
            lang="en"
        />
    )
}

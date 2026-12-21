import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { FC } from '@/features/core/logic/react-types'
import { getDatabaseClient } from '@/setup/database-client'
import { BlogBackground } from './background'
import { BlogStorage } from './storage'
import { BlogPostPage } from './ui'
import { BackgroundSentryErrorHandler } from '@/features/error-handling/services/sentry'

const errorHandling = new BackgroundSentryErrorHandler({
    logger: new ConsoleLoggerService({ minLevel: 'debug' }),
})

export const BlogPostRoute: FC = () => {
    const background = new BlogBackground(new BlogStorage(getDatabaseClient()))

    return (
        <BlogPostPage background={background} errorHandling={errorHandling} />
    )
}

import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import type { FC } from "@/features/core/logic/react-types";
import { getDatabaseClient } from "@/features/core/live/setup/database-client";
import { BlogBackgroundLogic } from "@/features/blog/logic/blog-background-logic";
import { BlogStorage } from "@app/common/features/blog/storage/blog-storage";
import { BlogPostPage } from "@/features/blog/ui";
import { BackgroundSentryErrorHandlingService } from "@/features/error-handling/services/background-sentry-error-handling-service";

const errorHandling = new BackgroundSentryErrorHandlingService({
  logger: new ConsoleLoggerService({ minLevel: "debug" }),
});

export const BlogPostRoute: FC = () => {
  const background = new BlogBackgroundLogic({
    storage: new BlogStorage({ storage: getDatabaseClient() }),
  });

  return <BlogPostPage background={background} errorHandling={errorHandling} />;
};

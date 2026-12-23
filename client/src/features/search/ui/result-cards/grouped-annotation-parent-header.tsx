import { ReferenceHeaderIcon } from "./utils/top-level-helpers";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Skeleton } from "@/features/core/ui/coss/skeleton";
import { ExtUIContextType } from "@/features/core/live/ui/types";

export const GroupedAnnotationParentHeader = ({
  groupedParentEntity,
  groupedParentHeaderText,
  bgModules,
  services,
}: {
  groupedParentEntity: ContentEntity | undefined;
  groupedParentHeaderText: string | undefined;
  bgModules: ExtUIContextType["bgModules"] | undefined;
  services: ExtUIContextType["services"] | undefined;
}) =>
  groupedParentEntity && groupedParentHeaderText ? (
    <div
      data-testid="grouped-annotation-parent-header"
      data-result-card-mobile-action-target="true"
      className={cn(
        "flex items-center gap-3 w-full box-border p-2 [.result-card-frame[data-view-mode='list']_&[data-social-author-header='true']]:pb-1.5",
        cn(cn("gap-2"), undefined),
      )}
    >
      <ReferenceHeaderIcon
        entity={groupedParentEntity}
        bgModules={bgModules}
        runtimeConfig={services!.runtimeConfig}
      />
      <div
        data-result-card-mobile-action-target="true"
        className={cn(
          "text-base text-foreground whitespace-nowrap overflow-hidden text-ellipsis flex-1 min-w-0",
        )}
      >
        {groupedParentHeaderText}
      </div>
    </div>
  ) : (
    <div
      data-testid="grouped-annotation-parent-header-loading"
      data-result-card-mobile-action-target="true"
      className={cn(
        "flex items-center gap-3 w-full box-border p-2 [.result-card-frame[data-view-mode='list']_&[data-social-author-header='true']]:pb-1.5",
        cn(cn("gap-2"), "pointer-events-none", undefined),
      )}
    >
      <Skeleton className="size-4.5 flex-none" />
      <Skeleton className="w-2/3 max-w-70 h-3" />
    </div>
  );

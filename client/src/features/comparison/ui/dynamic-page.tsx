import type { FC } from "react";
import { Navigate, useParams } from "react-router-dom";
import { ComparisonPageWrapper } from "./components/page-wrapper";
import { comparisonPages } from "../utils/pages";
import { comparisonTools } from "../utils/tools";
import { ComparisonTool, ComparisonPageConfig } from "../types";
import type { IconKeys } from "@/features/icons/types";
interface Props {
  config?: ComparisonPageConfig;
  downloadIcon: IconKeys;
}
export const DynamicComparisonPage: FC<Props> = ({
  config: propConfig,
  downloadIcon,
}) => {
  const { slug } = useParams<{
    slug: string;
  }>();
  const pageConfig = propConfig || comparisonPages.find((p) => p.slug === slug);
  if (!pageConfig) {
    return <Navigate to="/" replace />;
  }
  const alternatives = pageConfig.alternativeIds
    .map((id) => comparisonTools.find((t) => t.id === id))
    .filter((t): t is ComparisonTool => !!t);
  return (
    <ComparisonPageWrapper
      config={pageConfig}
      alternatives={alternatives}
      lang="en"
      downloadIcon={downloadIcon}
    />
  );
};

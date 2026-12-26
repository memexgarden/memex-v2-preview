import type { FC, ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { DirectComparisonPage } from "./components/page";
import { findDirectComparisonPage } from "../utils/page-lookup";
export const DynamicDirectComparisonPage: FC<{
  renderPageChrome(page: ReactNode): ReactNode;
}> = ({ renderPageChrome }) => {
  const { slug } = useParams<{
    slug: string;
  }>();
  const pageConfig = findDirectComparisonPage(slug);
  if (!pageConfig) {
    return <Navigate to="/" replace />;
  }
  return renderPageChrome(<DirectComparisonPage config={pageConfig} />);
};

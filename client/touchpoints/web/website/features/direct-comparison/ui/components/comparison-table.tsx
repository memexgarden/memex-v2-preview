import type { FC } from "react";
import { Badge } from "@/features/core/ui/coss/badge";
import { Table, TableHead } from "@/features/core/ui/coss/table";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import type {
  DirectComparisonFeatureMatrixSection,
  DirectComparisonSupportedContentTypesSection,
} from "../../types";
import type {
  ReusableComparisonTableProps,
  ReusableComparisonTableRow,
} from "./comparison-table-props";
import {
  DIRECT_COMPARISON_CONTENT_ICONS,
  isDirectComparisonContentIcon,
  normalizeComparisonValueToSupportValue,
  SECTION_STYLE,
} from "./page-helpers";
import { ContentTypeSupportValue } from "./support-value";

export const ReusableComparisonTable: FC<ReusableComparisonTableProps> = ({
  title,
  caption,
  leftHeader,
  leftHeaderAriaLabel,
  memexHeader,
  competitorHeader,
  rows,
}) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      {title ? (
        <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{title}</h2>
      ) : null}
    </header>
    <div className={"bg-card my-0 mx-auto w-full max-w-330"}>
      <Table className={""}>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>
            <th scope="col" aria-label={leftHeaderAriaLabel}>
              {leftHeader}
            </th>
            <th scope="col">{memexHeader}</th>
            <th scope="col">{competitorHeader}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) =>
            row.kind === "group" ? (
              <tr key={row.key}>
                <TableHead colSpan={3} scope="rowgroup">
                  {row.label}
                </TableHead>
              </tr>
            ) : (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{row.memex}</td>
                <td>{row.competitor}</td>
              </tr>
            ),
          )}
        </tbody>
      </Table>
    </div>
  </section>
);

export const buildFeatureMatrixRows = (
  section: DirectComparisonFeatureMatrixSection,
): ReusableComparisonTableRow[] =>
  section.groups.flatMap((group) => [
    ...(group.title
      ? [
          {
            kind: "group" as const,
            key: `${group.title}-group`,
            label: group.title,
          },
        ]
      : []),
    ...group.rows.map((row) => ({
      kind: "row" as const,
      key: `${group.title}-${row.feature}`,
      label: (
        <Badge
          className={
            "whitespace-normal items-center justify-start flex min-h-full w-full"
          }
        >
          {row.feature}
        </Badge>
      ),
      memex: (
        <ContentTypeSupportValue
          value={normalizeComparisonValueToSupportValue(row.memex)}
        />
      ),
      competitor: (
        <ContentTypeSupportValue
          value={normalizeComparisonValueToSupportValue(row.competitor)}
        />
      ),
    })),
  ]);

export const buildSupportedContentRows = (
  section: DirectComparisonSupportedContentTypesSection,
): ReusableComparisonTableRow[] => [
  ...(section.title
    ? [
        {
          kind: "group" as const,
          key: `${section.title}-separator`,
          label: section.title,
        },
      ]
    : []),
  ...section.items.map((item) => {
    const isThemeColoredIcon =
      item.icon === "globe" ||
      item.icon === "highlight" ||
      item.icon === "imageIcon" ||
      item.icon === "rss";
    const itemIcon = item.icon ? (
      <SourceIcon
        icon={
          isDirectComparisonContentIcon(item.icon)
            ? DIRECT_COMPARISON_CONTENT_ICONS[item.icon]
            : item.icon
        }
        originalImage={item.useOriginalIcon === true && !isThemeColoredIcon}
      />
    ) : null;
    return {
      kind: "row" as const,
      key: item.label,
      label: (
        <>
          <Badge
            className={
              "whitespace-normal items-center justify-start flex min-h-full w-full"
            }
          >
            {itemIcon}
            {item.label}
          </Badge>
          {item.notes && (
            <p className="mt-1 whitespace-normal text-sm font-normal text-muted-foreground">
              {item.notes}
            </p>
          )}
        </>
      ),
      memex: <ContentTypeSupportValue value={item.memex} />,
      competitor: <ContentTypeSupportValue value={item.competitor} />,
    };
  }),
];

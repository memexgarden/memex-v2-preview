import { ScrollArea } from "@/features/core/ui/coss/scroll-area";
import {
  DirectComparisonCallToAction,
  DirectComparisonFAQSection,
  DirectComparisonImage,
  DirectComparisonPageConfig,
  DirectComparisonProduct,
  DirectComparisonSection,
} from "../../types";
import { Button } from "@/features/core/ui/coss/button";
import { secureLinkRel } from "@/features/core/utils/secure-link-rel";
import { Fragment, useEffect, type CSSProperties, type FC } from "react";
import Icon from "@/features/core/ui/components/icon";
import { SEOMeta } from "@/features/core/ui/website-seo";
import { SHARED_OG_IMAGE_URLS } from "@/features/core/utils/website/site-config";
import {
  createDirectComparisonStructuredData,
  getDirectComparisonCanonicalUrl,
} from "../../utils/structured-data";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import { useLogic } from "@/features/core/logic/use-logic";
import { DirectComparisonChapterNavigationLogic } from "../direct-comparison-chapter-navigation-logic";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import {
  buildFeatureMatrixRows,
  buildSupportedContentRows,
  ReusableComparisonTable,
} from "./comparison-table";
import {
  EvidenceGallery,
  ScreenshotCompare,
  YouTubeEvidence,
} from "./evidence-sections";
import { MediaFeatureComparison } from "./media-feature-comparison";
import {
  createAnchorId,
  getChapterNavigationItems,
  SECTION_STYLE,
  type ChapterNavigationItem,
} from "./page-helpers";
import { ProductHeaderLogo } from "./product-header-logo";
import {
  DecisionQa,
  FinalVerdict,
  ProsCons,
  QuickVerdict,
  TextBlock,
  ToolComparisonList,
  WorkflowTeardown,
} from "./text-sections";

interface DirectComparisonPageProps {
  config: DirectComparisonPageConfig;
}
const OLIVER_X_URL = "https://x.com/oli_tools";
export const DirectComparisonPage: FC<DirectComparisonPageProps> = ({
  config,
}) => {
  const canonicalUrl = getDirectComparisonCanonicalUrl(config.slug);
  const structuredData = createDirectComparisonStructuredData(config);
  const cta = config.finalCta ?? {
    title: "Pick the reading app that suits you most",
    description:
      "Memex for real-web research and/or Readwise for the best reader app on the market.",
  };
  const chapterNavigationItems = getChapterNavigationItems(config);
  return (
    <div
      className={"bg-background text-foreground min-h-screen"}
      style={
        {
          "--hero-min-height": "clamp(560px, 76vh, 860px)",
          "--chapter-columns": "minmax(180px, 220px) minmax(0, 60vw)",
          "--chapter-nav-max-height": "calc(100vh - 64px)",
        } as CSSProperties
      }
    >
      <SEOMeta
        title={config.title}
        description={config.description}
        canonicalUrl={canonicalUrl}
        ogImage={config.ogImage ?? SHARED_OG_IMAGE_URLS.comparison}
        ogImageAlt={
          config.ogImageAlt ??
          config.hero.image?.alt ??
          `${config.products.memex.name} and ${config.products.competitor.name} comparison`
        }
        ogImageWidth={config.ogImageWidth}
        ogImageHeight={config.ogImageHeight}
        ogImageType={config.ogImageType}
        ogType="article"
        author={config.hero.author}
        publishedDate={config.hero.publishedDate}
        modifiedDate={config.updatedAt ?? config.lastReviewed}
        structuredData={structuredData}
      />
      <Hero config={config} />
      <div
        className={
          "relative grid w-full grid-cols-(--chapter-columns) justify-center gap-8"
        }
      >
        <ChapterNavigation items={chapterNavigationItems} />
        <main className={"flex flex-col my-0 mx-auto w-full"}>
          {config.sections.map((section, index) => (
            <div
              id={createAnchorId(section.title, index)}
              key={`${section.type}-${section.title}-${index}`}
              className={""}
            >
              <SectionRenderer
                section={section}
                memexProduct={config.products.memex}
                competitorProduct={config.products.competitor}
              />
            </div>
          ))}
          {config.faq && (
            <div id="faq" className={""}>
              <FaqSection section={config.faq} />
            </div>
          )}
          <div id="get-started" className={""}>
            <FinalCta cta={cta} products={config.products} />
          </div>
        </main>
      </div>
    </div>
  );
};
const ChapterNavigation: FC<{
  items: ChapterNavigationItem[];
}> = ({ items }) => {
  const websiteInputs1: ConstructorParameters<
    typeof DirectComparisonChapterNavigationLogic
  >[0]["initialInputs"] = {
    initialActiveItemId: items[0]?.id ?? "",
  };
  const { logic, state } = useLogic({
    LogicClass: DirectComparisonChapterNavigationLogic,
    deps: {},
    initialInputs: websiteInputs1,
  });
  // Effect: IntersectionObserver on the chapter sections that keeps the
  // active chapter in step with what is scrolled into view.
  useEffect(() => {
    if (items.length === 0) {
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      logic.setActiveItemId(items[0]?.id ?? "");
      return;
    }
    const visibleItemIds = new Set<string>();
    const updateActiveItem = () => {
      const nextActiveItem =
        items.find((item) => visibleItemIds.has(item.id)) ?? items[0];
      logic.setActiveItemId(nextActiveItem?.id ?? "");
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!(entry.target instanceof HTMLElement)) {
            continue;
          }
          if (entry.isIntersecting) {
            visibleItemIds.add(entry.target.id);
          } else {
            visibleItemIds.delete(entry.target.id);
          }
        }
        updateActiveItem();
      },
      {
        root: null,
        rootMargin: "-35% 0px -55% 0px",
        threshold: 0,
      },
    );
    for (const item of items) {
      const section = document.getElementById(item.id);
      if (section) {
        observer.observe(section);
      }
    }
    return () => {
      observer.disconnect();
    };
  }, [items, logic]);
  if (items.length === 0) {
    return null;
  }
  return (
    <nav
      aria-label="Page chapters"
      className={
        "sticky top-8 mt-12 flex max-h-(--chapter-nav-max-height) flex-col self-start"
      }
    >
      <ScrollArea className={"flex flex-col"}>
        <div className={"pt-1 pr-0 pb-1 pl-4"}>
          <div className={"mb-3"}>Chapters</div>
          <ol className={"flex flex-col gap-2 m-0 p-0"}>
            {items.map((item) => (
              <li key={item.id}>
                <Button
                  variant="link"
                  render={
                    <a
                      href={`#${item.id}`}
                      aria-label={item.title}
                      rel={secureLinkRel(undefined, undefined)}
                    />
                  }
                  aria-current={
                    item.id === state.activeItemId ? "location" : undefined
                  }
                >
                  {item.title}
                </Button>
              </li>
            ))}
          </ol>
        </div>
      </ScrollArea>
    </nav>
  );
};
const Hero: FC<{
  config: DirectComparisonPageConfig;
}> = ({ config }) => {
  return (
    <section
      className={
        "overflow-hidden items-end flex relative bg-background min-h-(--hero-min-height) px-4"
      }
      style={SECTION_STYLE}
    >
      {config.hero.image && <HeroCoverImage image={config.hero.image} />}
      <div
        className={
          "flex flex-col justify-end gap-8 m-0 max-w-300 relative w-full"
        }
      >
        <div className={"grid gap-6 w-full max-w-270"}>
          {config.hero.eyebrow && (
            <p className={"m-0"}>{config.hero.eyebrow}</p>
          )}
          <h1 className="m-0 whitespace-pre-line">{config.hero.title}</h1>
          <p className={"m-0 w-full max-w-260"}>{config.hero.subtitle}</p>
          {(config.hero.author || config.hero.publishedDate) && (
            <div className={"text-base m-0 flex flex-wrap gap-3 items-center"}>
              {config.hero.author && (
                <span className={"inline-flex items-center gap-4"}>
                  {config.hero.authorImage && (
                    <ResolvedImage
                      src={config.hero.authorImage}
                      srcSet={config.hero.authorImageSrcSet}
                      component="img"
                      className="size-10 object-cover"
                      sizes={config.hero.authorImageSizes ?? "42px"}
                      alt={`${config.hero.author} author`}
                      width="42"
                      height="42"
                      loading="eager"
                      decoding="async"
                    />
                  )}
                  <span className={"text-muted-foreground text-base"}>
                    {config.hero.author}
                  </span>

                  <LazyTooltip
                    render={<span className="inline-flex" />}
                    content={"Oli on X"}
                  >
                    <Button
                      aria-label="Oli on X"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => {
                        window.open(
                          OLIVER_X_URL,
                          "_blank",
                          "noopener,noreferrer",
                        );
                      }}
                      className={""}
                    >
                      <Icon icon="xLogo" size="14px" />
                    </Button>
                  </LazyTooltip>
                </span>
              )}
              {config.hero.publishedDate && (
                <span className={""}>
                  Published{" "}
                  {new Date(config.hero.publishedDate).toLocaleDateString(
                    "en-US",
                    {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                    },
                  )}
                </span>
              )}
            </div>
          )}
          <p className="m-0 text-sm text-muted-foreground">
            {config.disclosure}
          </p>
        </div>
      </div>
    </section>
  );
};
const HeroCoverImage: FC<{
  image: DirectComparisonImage;
}> = ({ image }) => (
  <picture
    className={
      "items-end flex h-full inset-0 justify-center absolute w-full z-0"
    }
  >
    <ResolvedImage
      src={image.src}
      srcSet={image.srcSet}
      component="img"
      className="block h-auto max-h-full max-w-full w-full"
      sizes={image.sizes ?? "100vw"}
      alt={image.alt}
      width={image.width}
      height={image.height}
      loading={image.priority === false ? "lazy" : "eager"}
      fetchPriority={image.priority === false ? "auto" : "high"}
      decoding="async"
    />
  </picture>
);
const SectionRenderer: FC<{
  section: DirectComparisonSection;
  memexProduct: DirectComparisonProduct;
  competitorProduct: DirectComparisonProduct;
}> = ({ section, memexProduct, competitorProduct }) => {
  const memexName = memexProduct.name;
  const competitorName = competitorProduct.name;
  switch (section.type) {
    case "textBlock":
      return <TextBlock section={section} />;
    case "quickVerdict":
      return <QuickVerdict section={section} competitorName={competitorName} />;
    case "evidenceGallery":
      return <EvidenceGallery section={section} />;
    case "screenshotCompare":
      return <ScreenshotCompare section={section} />;
    case "youtubeEvidence":
      return <YouTubeEvidence section={section} />;
    case "featureMatrix":
      return (
        <ReusableComparisonTable
          title={section.title}
          caption={section.caption}
          leftHeader={null}
          leftHeaderAriaLabel="Feature"
          memexHeader={<ProductHeaderLogo product={memexProduct} />}
          competitorHeader={<ProductHeaderLogo product={competitorProduct} />}
          rows={buildFeatureMatrixRows(section)}
        />
      );
    case "supportedContentTypes":
      return (
        <ReusableComparisonTable
          title=""
          leftHeader={null}
          leftHeaderAriaLabel="Content type"
          memexHeader={<ProductHeaderLogo product={memexProduct} />}
          competitorHeader={<ProductHeaderLogo product={competitorProduct} />}
          rows={buildSupportedContentRows(section)}
        />
      );
    case "toolComparisonList":
      return <ToolComparisonList section={section} />;
    case "mediaFeatureComparison":
      return (
        <MediaFeatureComparison
          section={section}
          memexProduct={memexProduct}
          competitorProduct={competitorProduct}
        />
      );
    case "prosCons":
      return <ProsCons section={section} />;
    case "workflowTeardown":
      return (
        <WorkflowTeardown
          section={section}
          memexName={memexName}
          competitorName={competitorName}
        />
      );
    case "decisionQa":
      return <DecisionQa section={section} />;
    case "finalVerdict":
      return <FinalVerdict section={section} />;
    default:
      return null;
  }
};
const FaqSection: FC<{
  section: DirectComparisonFAQSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
    <dl className={"flex flex-col gap-4 my-0 mx-auto max-w-210"}>
      {section.items.map((item) => (
        <div key={item.question} className={"pb-4"}>
          <dt className={"text-foreground mt-0 mr-0 mb-2 ml-0"}>
            {item.question}
          </dt>
          <dd className={"text-muted-foreground m-0"}>{item.answer}</dd>
        </div>
      ))}
    </dl>
  </section>
);
const FinalCta: FC<{
  cta: DirectComparisonCallToAction;
  products: DirectComparisonPageConfig["products"];
}> = ({ cta, products }) => {
  const actions = cta.actions ?? [
    {
      label: "Get started with Memex",
      href: "/auth",
      product: "memex" as const,
    },
    {
      label: `Get started with ${products.competitor.name.replace(" Reader", "")}`,
      href: products.competitor.url ?? "#",
      product: "competitor" as const,
    },
  ];
  return (
    <section
      className={"flex flex-col items-center gap-4 px-4"}
      style={{ paddingBlock: "5rem" }}
    >
      <h2>{cta.title}</h2>
      <p>
        {cta.description.split("\n").map((line, index) => (
          <Fragment key={line}>
            {line}
            {index < cta.description.split("\n").length - 1 ? <br /> : null}
          </Fragment>
        ))}
      </p>
      <div className={"items-center flex flex-wrap gap-3 justify-center mt-2"}>
        {actions.map((action) => {
          const product = products[action.product];
          const isExternal = /^https?:\/\//.test(action.href);
          return (
            <Button
              variant="link"
              render={
                <a
                  href={action.href}
                  aria-label={action.label}
                  rel={isExternal ? "noopener noreferrer" : undefined}
                  target={isExternal ? "_blank" : undefined}
                />
              }
              key={`${action.product}-${action.href}`}
              className={
                "items-center inline-flex gap-2 justify-center min-w-55"
              }
            >
              {product.logoIcon && <Icon icon={product.logoIcon} />}
              <span>{action.label}</span>
            </Button>
          );
        })}
      </div>
    </section>
  );
};

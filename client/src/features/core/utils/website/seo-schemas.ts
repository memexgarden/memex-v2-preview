import {
  getCanonicalWebsiteUrl,
  getWebsiteUrl,
} from "@/features/core/utils/website/site-config";

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface FAQSchemaItem {
  question: string;
  answer: string;
}

export interface ItemListSchemaItem {
  name: string;
  description: string;
  path: string;
}

export const createBreadcrumbSchema = (items: BreadcrumbItem[]) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map((item, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: item.name,
    item: getWebsiteUrl(item.path),
  })),
});

export const createFAQPageSchema = (items: FAQSchemaItem[]) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: items.map((item) => ({
    "@type": "Question",
    name: item.question,
    acceptedAnswer: {
      "@type": "Answer",
      text: item.answer,
    },
  })),
});

export const createItemListSchema = (input: {
  name: string;
  description: string;
  path: string;
  dateModified?: string;
  items: ItemListSchemaItem[];
}) => {
  const schema = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: input.name,
    description: input.description,
    url: getCanonicalWebsiteUrl(input.path),
    itemListElement: input.items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      description: item.description,
      url: getCanonicalWebsiteUrl(item.path),
    })),
  } as Record<string, unknown>;

  if (input.dateModified) {
    schema.dateModified = input.dateModified;
  }

  return schema;
};

export const createWebApplicationSchema = (input: {
  name: string;
  description: string;
  path: string;
  dateModified?: string;
}) => {
  const schema = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: input.name,
    description: input.description,
    url: getCanonicalWebsiteUrl(input.path),
    applicationCategory: "ProductivityApplication",
    operatingSystem: "Web",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  } as Record<string, unknown>;

  if (input.dateModified) {
    schema.dateModified = input.dateModified;
  }

  return schema;
};

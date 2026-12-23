export interface SkillMetadata {
  id: string;
  title: string;
  description: string;
  seoTitle: string;
  seoDescription: string;
  seoKeywords: string[];
  faq?: {
    question: string;
    answer: string;
  }[];
  tags: string[];
}

export interface SkillDetail {
  metadata: SkillMetadata;
  markdown: string;
}

import { getWebsiteUrl } from '../../../site-config'
import type { SkillMetadata } from '../types'

export const createSkillFaqSchema = (skill: SkillMetadata, path: string) =>
    skill.faq == null || skill.faq.length === 0
        ? undefined
        : {
              '@context': 'https://schema.org',
              '@type': 'FAQPage',
              mainEntity: skill.faq.map((item) => ({
                  '@type': 'Question',
                  name: item.question,
                  acceptedAnswer: {
                      '@type': 'Answer',
                      text: item.answer,
                  },
              })),
              mainEntityOfPage: getWebsiteUrl(path),
          }

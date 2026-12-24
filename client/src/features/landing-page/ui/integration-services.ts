// `invertInDark` marks a black brand asset that needs inverting on the dark theme.
export const INTEGRATION_SERVICE_PILLS = [
  {
    id: "chatgpt",
    label: "ChatGPT",
    icon: "openAIicon",
    invertIcon: true,
    invertInDark: true,
  },
  {
    id: "claude",
    label: "Claude",
    icon: "claude",
    invertIcon: true,
    invertInDark: false,
  },
  {
    id: "grok",
    label: "Grok",
    icon: "grok",
    invertIcon: true,
    invertInDark: true,
  },
  {
    id: "openclaw",
    label: "OpenClaw",
    icon: "openclaw",
    invertIcon: true,
    invertInDark: true,
  },
  {
    id: "hermes",
    label: "Hermes",
    icon: "hermesagent",
    invertIcon: true,
    invertInDark: true,
  },
] as const;

export type IntegrationService = (typeof INTEGRATION_SERVICE_PILLS)[number];

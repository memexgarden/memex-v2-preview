import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";

export function getInjectionShadowRoot(host: HTMLElement): ShadowRoot {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  attachUiStylesToShadowRoot(root);
  return root;
}

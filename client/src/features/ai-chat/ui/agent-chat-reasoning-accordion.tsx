import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/features/core/ui/coss/accordion";
import { BrainIcon } from "@/features/icons/ui";
import { ActivityShimmerOverlay } from "./timeline/activity-shimmer";
import type { ThreadTimelineParts } from "./timeline/thread-timeline";

/** The collapsible reasoning of a response, open or closed by its key. */
export const AgentChatReasoningAccordion = ({
  reasoning,
  reasoningKey,
  isExpanded,
  streaming,
  counters,
  ChatMarkdown,
  onToggle,
}: {
  reasoning: string;
  reasoningKey: string;
  isExpanded: boolean;
  streaming: boolean;
  counters: Record<string, number>;
  ChatMarkdown: ThreadTimelineParts["ChatMarkdown"];
  onToggle: () => void;
}) => (
  <Accordion value={isExpanded ? [reasoningKey] : []} onValueChange={onToggle}>
    <AccordionItem value={reasoningKey}>
      <AccordionTrigger className="justify-start [&_[data-slot=accordion-indicator]]:ml-0">
        <span className="inline-flex items-center gap-2">
          <BrainIcon className="size-4 shrink-0" />
          {streaming ? (
            <span className="relative overflow-hidden">
              Thinking…
              <ActivityShimmerOverlay>Thinking…</ActivityShimmerOverlay>
            </span>
          ) : (
            "Thought"
          )}
        </span>
      </AccordionTrigger>
      <AccordionPanel>
        <ChatMarkdown
          text={reasoning}
          counters={counters}
          streaming={streaming}
        />
      </AccordionPanel>
    </AccordionItem>
  </Accordion>
);

import { CircleAlertIcon, SparklesIcon, StickyNoteIcon } from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "../../core/ui/coss/card.js";
import { MessagePanel } from "../../core/ui/registry/message-panel/message-panel.js";

export function MessagePanelExamples() {
  return (
    <section aria-label="MessagePanel">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>MessagePanel</h2>
          </CardTitle>
          <CardDescription>
            A centred message with an optional icon, subtitle and up to two
            actions, for empty states, errors, upsells and other panels that
            stand in for content. Use it instead of composing the Empty parts by
            hand.
          </CardDescription>
        </CardHeader>
        <CardPanel className="grid gap-4 md:grid-cols-2">
          <MessagePanel
            icon={<StickyNoteIcon aria-hidden="true" />}
            title="No notes yet"
            subtitle="Start typing above to add your first note."
          />
          <MessagePanel
            size="compact"
            icon={<CircleAlertIcon aria-hidden="true" />}
            title="Transcript not loaded"
            subtitle="Could not find the function public.get_content_processing_transcription_progress(p_request_id) in the schema cache"
            primaryAction={{ label: "Retry", onClick: () => {} }}
          />
          <MessagePanel
            icon={<SparklesIcon aria-hidden="true" />}
            title="Summaries need credits"
            subtitle="Buy a credit pack or bring your own key."
            primaryAction={{
              label: "Buy credits",
              onClick: () => {},
            }}
            secondaryAction={{
              label: "Add a key",
              onClick: () => {},
            }}
          />
          <MessagePanel size="compact" title="Nothing here" />
        </CardPanel>
      </Card>
    </section>
  );
}

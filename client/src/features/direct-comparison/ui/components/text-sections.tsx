import type { FC } from "react";
import { Card } from "@/features/core/ui/coss/card";
import type {
  DirectComparisonDecisionQaSection,
  DirectComparisonFinalVerdictSection,
  DirectComparisonProsConsSection,
  DirectComparisonQuickVerdictSection,
  DirectComparisonTextBlockSection,
  DirectComparisonToolComparisonListSection,
  DirectComparisonWorkflowTeardownSection,
} from "../../types";
import { SECTION_STYLE } from "./page-helpers";

export const TextBlock: FC<{
  section: DirectComparisonTextBlockSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <div className={"my-0 mx-auto max-w-210"}>
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.body.map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
    </div>
  </section>
);

export const QuickVerdict: FC<{
  section: DirectComparisonQuickVerdictSection;
  competitorName: string;
}> = ({ section, competitorName }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
    <div className={"grid gap-6 grid-cols-2 my-0 mx-auto max-w-260"}>
      <Card className={"block"}>
        <h3 className={"mt-0 mr-0 mb-4 ml-0"}>Choose Memex if...</h3>
        <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
          {section.memexReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </Card>
      <Card className={"block"}>
        <h3 className={"mt-0 mr-0 mb-4 ml-0"}>Choose {competitorName} if...</h3>
        <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
          {section.competitorReasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </Card>
    </div>
  </section>
);

export const ToolComparisonList: FC<{
  section: DirectComparisonToolComparisonListSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
    <div className={"grid gap-6 grid-cols-2 my-0 mx-auto max-w-260"}>
      {[section.memex, section.competitor].map((list) => (
        <Card key={list.title} className={"block"}>
          <h3 className={"mt-0 mr-0 mb-4 ml-0"}>{list.title}</h3>
          <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
            {list.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  </section>
);

export const ProsCons: FC<{
  section: DirectComparisonProsConsSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
    <div className={"grid gap-6 grid-cols-2 my-0 mx-auto max-w-260"}>
      {[section.memex, section.competitor].map((list) => (
        <Card key={list.title} className={"block"}>
          <h3 className={"mt-0 mr-0 mb-4 ml-0"}>{list.title}</h3>
          <h4 className={"mt-6 mr-0 mb-2 ml-0"}>Pros</h4>
          <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
            {list.pros.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <h4 className={"mt-6 mr-0 mb-2 ml-0"}>Cons</h4>
          <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
            {list.cons.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  </section>
);

export const WorkflowTeardown: FC<{
  section: DirectComparisonWorkflowTeardownSection;
  memexName: string;
  competitorName: string;
}> = ({ section, memexName, competitorName }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <header
      className={"flex flex-col gap-3 mt-0 mr-auto mb-8 ml-auto max-w-210"}
    >
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      {section.description && <p className={"m-0"}>{section.description}</p>}
    </header>
    <div className={"flex flex-col gap-6 my-0 mx-auto max-w-230"}>
      {section.steps.map((step, index) => (
        <article key={step.title} className={"flex items-start gap-4 p-6"}>
          <div className={"flex h-8 w-8 shrink-0 items-center justify-center"}>
            {index + 1}
          </div>
          <div className={"min-w-0 flex-1"}>
            <h3 className={"mt-0 mr-0 mb-4 ml-0"}>{step.title}</h3>
            <p>{step.observation}</p>
            <div className={"grid gap-4 grid-cols-2 mt-4"}>
              <p>
                <strong>{memexName}:</strong> {step.memex}
              </p>
              <p>
                <strong>{competitorName}:</strong> {step.competitor}
              </p>
            </div>
          </div>
        </article>
      ))}
    </div>
  </section>
);

export const DecisionQa: FC<{
  section: DirectComparisonDecisionQaSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
    <div className={"flex flex-col gap-4 my-0 mx-auto max-w-210"}>
      {section.questions.map((item) => (
        <article key={item.question} className={"pb-4"}>
          <h3>{item.question}</h3>
          <p>{item.answer}</p>
        </article>
      ))}
    </div>
  </section>
);

export const FinalVerdict: FC<{
  section: DirectComparisonFinalVerdictSection;
}> = ({ section }) => (
  <section className={"px-4"} style={SECTION_STYLE}>
    <Card className={"block my-0 mx-auto max-w-210"}>
      <h2 className={"mt-0 mr-auto mb-8 ml-auto max-w-210"}>{section.title}</h2>
      <p>{section.body}</p>
      <ul className={"text-muted-foreground flex flex-col gap-2 m-0 pl-6"}>
        {section.recommendationBullets.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </Card>
  </section>
);

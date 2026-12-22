import { Tabs, TabsList, TabsTab } from "@/features/core/ui/coss/tabs";
import type { NotesSidebarSection } from "../types";
import type { NotesListViewLogic } from "../notes-list-view-logic";

export const NotesListSectionTabs = (props: {
  selectedSidebarSection: NotesSidebarSection;
  setSelectedSidebarSection: NotesListViewLogic["setSelectedSidebarSection"];
}) => {
  const { selectedSidebarSection, setSelectedSidebarSection } = props;
  return (
    <Tabs
      value={selectedSidebarSection}
      onValueChange={(value) =>
        setSelectedSidebarSection(value as NotesSidebarSection)
      }
      className="mx-2 mt-2"
    >
      <TabsList aria-label="Notes sections" className="w-full">
        <TabsTab value="notes" data-testid="notes-section-tab-notes">
          Notes
        </TabsTab>
        <TabsTab value="namedEntities" data-testid="notes-section-tab-entities">
          Entities
        </TabsTab>
      </TabsList>
    </Tabs>
  );
};

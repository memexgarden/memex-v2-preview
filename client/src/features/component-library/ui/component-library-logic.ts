import { Logic } from "@app/common/features/core/logic/logic";
import type { FrontendLogicProps } from "../../core/logic/types.js";

export type ExampleFilter = "open" | "closed";
export type ExamplePlan = "free" | "team" | "business";
export type ExampleChannel = "email" | "sms" | "push";

interface ComponentLibraryState {
  filter: ExampleFilter;
  name: string;
  contactName: string;
  note: string;
  search: string;
  plan: ExamplePlan;
  includeArchive: boolean;
  channel: ExampleChannel;
  retainedOpen: boolean;
  historyOpen: boolean;
  dialogOpen: boolean;
  profileOpen: boolean;
  lastMenuAction: string | null;
  /** The example form shows its error after a submit with no name. */
  contactNameError: string | null;
  submitted: boolean;
  sortableItems: string[];
  audioPlaying: boolean;
  audioPositionMs: number;
  liveAudioPaused: boolean;
}

export class ComponentLibraryLogic extends Logic<
  FrontendLogicProps,
  ComponentLibraryState
> {
  private audioSampleIndex = 0;

  constructor(deps: FrontendLogicProps) {
    super({
      deps,
      initialState: {
        filter: "open",
        name: "",
        contactName: "",
        note: "",
        search: "",
        plan: "free",
        includeArchive: true,
        channel: "email",
        retainedOpen: false,
        historyOpen: false,
        dialogOpen: false,
        profileOpen: false,
        lastMenuAction: null,
        contactNameError: null,
        submitted: false,
        sortableItems: ["Draft", "Review", "Publish"],
        audioPlaying: false,
        audioPositionMs: 0,
        liveAudioPaused: false,
      },
    });
  }

  toggleAudio(): void {
    this.setState({ audioPlaying: !this.state.audioPlaying });
  }

  seekAudio(positionMs: number): void {
    if (Number.isFinite(positionMs)) {
      this.setState({
        audioPositionMs: Math.max(0, Math.min(positionMs, 60000)),
      });
    }
  }

  toggleLiveAudio(): void {
    this.setState({ liveAudioPaused: !this.state.liveAudioPaused });
  }

  sampleAudioLevel(): number {
    this.audioSampleIndex += 1;
    return 0.15 + Math.abs(Math.sin(this.audioSampleIndex * 0.07)) * 0.75;
  }

  chooseFilter(filter: ExampleFilter): void {
    this.setState({ filter });
  }

  reorderItems(sortableItems: string[]): void {
    this.setState({ sortableItems });
  }

  changeName(name: string): void {
    this.setState({ name });
  }

  changeContactName(contactName: string): void {
    this.setState({ contactName, contactNameError: null, submitted: false });
  }

  changeNote(note: string): void {
    this.setState({ note, submitted: false });
  }

  changeSearch(search: string): void {
    this.setState({ search });
  }

  choosePlan(plan: ExamplePlan): void {
    this.setState({ plan });
  }

  setIncludeArchive(includeArchive: boolean): void {
    this.setState({ includeArchive });
  }

  chooseChannel(channel: ExampleChannel): void {
    this.setState({ channel });
  }

  setRetainedOpen(retainedOpen: boolean): void {
    this.setState({ retainedOpen });
  }

  setHistoryOpen(historyOpen: boolean): void {
    this.setState({ historyOpen });
  }

  openDialog(): void {
    this.setState({ dialogOpen: true });
  }

  closeDialog(): void {
    this.setState({ dialogOpen: false });
  }

  setProfileOpen(profileOpen: boolean): void {
    this.setState({ profileOpen });
  }

  chooseMenuAction(action: string): void {
    this.setState({ lastMenuAction: action });
  }

  submitForm(): void {
    if (this.state.contactName.trim() === "") {
      this.setState({ contactNameError: "Enter a name", submitted: false });
      return;
    }
    this.setState({ contactNameError: null, submitted: true });
  }

  cancelForm(): void {
    this.setState({
      contactName: "",
      note: "",
      contactNameError: null,
      submitted: false,
    });
  }
}

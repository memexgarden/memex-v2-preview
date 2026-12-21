import {
  StickyNote,
  LayoutGrid,
  Settings,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Minus,
  X,
  Check,
  CornerDownLeft,
  Search,
  Info,
  TriangleAlert,
  CircleX,
  CircleCheck,
  ExternalLink,
  Download,
  Copy,
  Pencil,
  Trash2,
  RefreshCw,
  MoreHorizontal,
  Clock,
} from "lucide-react";
import {
  Card,
  CardPanel,
  CardHeader,
  CardTitle,
  CardDescription,
} from "../../core/ui/coss/card.js";

export function IconExamples() {
  return (
    <section aria-label="Icons">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Icons</h2>
          </CardTitle>
          <CardDescription>Each icon has one meaning.</CardDescription>
        </CardHeader>
        <CardPanel>
          <ul
            className="divide-y grid grid-cols-1 md:grid-cols-4"
            aria-label="Icons"
          >
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <StickyNote aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  notes
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Goes to the notes.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <LayoutGrid aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  components
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Goes to the component library.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Settings aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  settings
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Goes to the settings.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <ChevronDown aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  chevron-down
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Opens a menu or a select.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <ChevronLeft aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  chevron-left
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Goes back, or shows earlier tabs.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <ChevronRight aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  chevron-right
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Opens a closed part, such as a Disclosure, or shows later
                  tabs.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Plus aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  plus
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Adds an item, or zooms in.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Minus aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  minus
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Zooms out, or takes a part away.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <X aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  close
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Closes a dialog or a panel, or takes a chip away.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Check aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  check
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Done, or chosen.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <CornerDownLeft aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  enter
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Saves a field, as the Enter key does.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Search aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  search
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Searches a list.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Info aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  info
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  A fact to know. The icon of an info Alert.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <TriangleAlert aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  warning
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Needs a look. The icon of a warning Alert.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <CircleX aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  error
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Failed. The icon of an error Alert and of a field error.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <CircleCheck aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  success
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Finished well. The icon of a success Alert.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <ExternalLink aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  external
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Opens in a new tab, or on another site.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Download aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  download
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Saves a file to the computer.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Copy aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  copy
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Copies text or a file to the clipboard.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Pencil aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  edit
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Edits an item.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Trash2 aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  trash
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Removes an item.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <RefreshCw aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  refresh
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Makes a part again from the data as it is now.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <MoreHorizontal aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  more
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Opens more actions.
                </p>
              </div>
            </li>
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex shrink-0 items-center justify-center">
                <Clock aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  clock
                </div>
                <p className="text-sm text-muted-foreground line-clamp-none">
                  Shows a history.
                </p>
              </div>
            </li>
          </ul>
        </CardPanel>
      </Card>
    </section>
  );
}

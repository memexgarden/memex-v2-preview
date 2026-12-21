import { Fragment } from "react";
import { PencilIcon, PlusIcon } from "lucide-react";
import { Badge } from "../../core/ui/coss/badge.js";
import { Button } from "../../core/ui/coss/button.js";
import {
  Card,
  CardAction,
  CardPanel,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "../../core/ui/coss/card.js";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../core/ui/coss/table.js";

const INVOICES = [
  { id: "1", name: "Invoice 1042", amount: "$120.00", overdue: false },
  { id: "2", name: "Invoice 1043", amount: "$89.50", overdue: true },
  { id: "3", name: "Invoice 1044", amount: "$310.00", overdue: false },
] as const;

export function ContainerExamples() {
  return (
    <section aria-label="Card, List, Table">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Card, List, Table</h2>
          </CardTitle>
          <CardDescription>Lists and tables on one surface.</CardDescription>
          <CardAction>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{INVOICES.length}</Badge>
              <Button size="sm" variant="outline">
                <PlusIcon /> Add
              </Button>
            </div>
          </CardAction>
        </CardHeader>
        <CardPanel className="flex flex-col gap-3">
          <ul className="divide-y" aria-label="Example list">
            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  Invoice 1042 <Badge variant="outline">Paid</Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Sent to Ada Lovelace
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span>3 Nov</span>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Edit invoice 1042"
                  title="Edit invoice 1042"
                >
                  <PencilIcon />
                </Button>
              </div>
            </li>

            <li className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  Invoice 1043 <Badge variant="destructive">Overdue</Badge>
                </div>
              </div>
              <div className="flex items-center gap-2">25 Oct</div>
            </li>
          </ul>
          <div className="divide-y" role="presentation">
            {[
              { label: "Owner", value: "Ada Lovelace" },
              { label: "Plan", value: "Team" },
            ].map((entry) => (
              <Fragment key={entry.label}>
                <dl className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <dt>{entry.label}</dt>
                    <dd>{entry.value}</dd>
                  </div>
                </dl>
              </Fragment>
            ))}
          </div>
          <Table>
            <TableCaption>Example invoices</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Invoice</TableHead>
                <TableHead scope="col" className="text-right">
                  Amount
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {INVOICES.map((invoice) => (
                <TableRow key={invoice.id}>
                  <TableCell>{invoice.name}</TableCell>
                  <TableCell
                    className={
                      invoice.overdue
                        ? "text-right font-semibold text-destructive"
                        : "text-right font-semibold"
                    }
                  >
                    {invoice.amount}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardPanel>
        <CardFooter>Amounts are in US dollars.</CardFooter>
      </Card>
    </section>
  );
}

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/features/core/ui/coss/table";
import { CoinsIcon } from "@/features/icons/ui";
import { SourceIcon } from "@/features/core/ui/components/source-icon";
import {
  formatCredits,
  formatCreditsPrice,
} from "@app/common/features/core/utils/billing/usage-balance";
import type { SelfHostedCreditPricesProps } from "../types";
import {
  BILLING_CREDIT_PRICE_ITEMS,
  getSelfHostedCreditPriceItems,
  type CreditPriceItem,
} from "./credit-price-rows";

/** The credit price of each kind of item. */
export function CreditPriceTable(props: { items: readonly CreditPriceItem[] }) {
  return (
    <Table>
      <TableBody>
        {props.items.map((item) => (
          <TableRow key={item.label}>
            <TableCell>
              <span className={"flex items-center gap-2"}>
                <SourceIcon
                  icon={item.icon}
                  originalImage={item.originalImage}
                  size={16}
                />
                {item.label}
              </span>
            </TableCell>
            <TableCell className={"text-end"}>
              {item.micros === 0 ? (
                "Free"
              ) : (
                <span className={"inline-flex items-center gap-1"}>
                  <CoinsIcon aria-hidden={"true"} className={"size-4"} />
                  {formatCredits(item.micros)}
                </span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** What the memex.garden credits of a self-hosted server pay for. */
export function SelfHostedCreditPrices(props: SelfHostedCreditPricesProps) {
  return (
    <CreditPriceTable items={getSelfHostedCreditPriceItems(props.prices)} />
  );
}

/** Every credit price with its description, for the billing settings. */
export function BillingCreditPrices() {
  return (
    <Table aria-label="Credit prices">
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Item</TableHead>
          <TableHead scope="col" className="text-end">
            Credits
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {BILLING_CREDIT_PRICE_ITEMS.map((item) => (
          <TableRow key={item.label}>
            <TableCell>
              <div className="flex items-center gap-2 whitespace-normal leading-normal">
                <SourceIcon
                  icon={item.icon}
                  originalImage={item.originalImage}
                  size={16}
                />
                <div>
                  {item.label}
                  {item.description && (
                    <span className="text-muted-foreground">
                      {" "}
                      {item.description}
                    </span>
                  )}
                </div>
              </div>
            </TableCell>
            <TableCell className="text-end">
              <span className="tabular-nums">
                {item.micros === 0 ? "Free" : formatCreditsPrice(item.micros)}
              </span>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

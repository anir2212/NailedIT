import { ImageOff } from "lucide-react";
import { ORDER_STATUS_LABELS, type NailSetConfig, type OrderEvent, type OrderStatus } from "@/types/order";
import { capitalize, formatDateTime } from "@/lib/order";
import { FINGERS } from "@/types/nails";
import { cn } from "@/lib/utils";

const tone: Partial<Record<OrderStatus, string>> = {
  proof_uploaded: "bg-amber-100 text-amber-800",
  changes_requested: "bg-amber-100 text-amber-800",
  shipped: "bg-sky-100 text-sky-800",
  delivered: "bg-green-100 text-green-800",
  cancelled: "bg-muted text-muted-foreground",
};

export const StatusBadge = ({ status }: { status: OrderStatus }) => (
  <span className={cn("text-xs font-body font-semibold px-2.5 py-1 rounded-full", tone[status] ?? "bg-primary/10 text-primary")}>
    {ORDER_STATUS_LABELS[status]}
  </span>
);

export const OrderTimeline = ({ events }: { events: OrderEvent[] }) => (
  <ol className="relative border-l-2 border-primary/20 ml-2 space-y-5">
    {events.map((e, i) => (
      <li key={`${e.at}-${i}`} className="ml-5">
        <span className="absolute -left-[7px] w-3 h-3 rounded-full gradient-coral" />
        <p className="font-body font-semibold text-sm">{ORDER_STATUS_LABELS[e.status]}</p>
        <p className="text-xs text-muted-foreground">{formatDateTime(e.at)}</p>
        {e.note && <p className="text-sm font-body mt-1">{e.note}</p>}
        {e.proofImage && (
          <img src={e.proofImage} alt="Proof photo of your finished set" className="mt-2 w-48 rounded-xl border border-border" />
        )}
      </li>
    ))}
  </ol>
);

export const SetSummary = ({ item, showSizes = false }: { item: NailSetConfig; showSizes?: boolean }) => (
  <div className="flex gap-4 items-start">
    <div className="w-20 h-20 rounded-2xl overflow-hidden bg-muted flex items-center justify-center shrink-0">
      {item.design.image ? (
        <img src={item.design.image} alt={item.design.name} className="w-full h-full object-cover" />
      ) : (
        <ImageOff className="w-6 h-6 text-muted-foreground" />
      )}
    </div>
    <div className="min-w-0 flex-1 font-body text-sm">
      <p className="font-display text-lg font-bold leading-tight">{item.design.name}</p>
      <p className="text-muted-foreground">
        {capitalize(item.shape)} · {capitalize(item.length)} · {capitalize(item.finish)}
      </p>
      {item.design.note && <p className="mt-1">Note: {item.design.note}</p>}
      {showSizes && (
        <table className="mt-2 text-xs">
          <tbody>
            {(["left", "right"] as const).map((h) => (
              <tr key={h}>
                <td className="pr-3 capitalize text-muted-foreground">{h}</td>
                {FINGERS.map((f) => (
                  <td key={f} className="pr-2 font-semibold">{item.sizes[h][f]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  </div>
);

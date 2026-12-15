import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { useAccount } from "@/store/account";
import { capitalize } from "@/lib/order";
import { formatShortDate } from "@/lib/delivery";
import { FINGERS } from "@/types/nails";

// Printable production spec for the nail studio. "Print" → "Save as PDF"
// in the browser produces the PDF to send (no paid PDF service needed).

const SpecSheetPage = () => {
  const { id } = useParams<{ id: string }>();
  const order = useAccount((s) => s.orders.find((o) => o.id === id));

  if (!order) {
    return (
      <main className="container mx-auto px-6 py-16 font-body">
        Order not found. <Link to="/admin" className="text-primary underline">Back to admin</Link>
      </main>
    );
  }

  return (
    <main className="bg-white text-black min-h-screen">
      <div className="container mx-auto px-6 py-6 flex gap-3 print:hidden">
        <Link to="/admin" className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded-full font-body text-sm">
          <ArrowLeft className="w-4 h-4" /> Admin
        </Link>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 gradient-coral text-primary-foreground px-4 py-2 rounded-full font-body text-sm font-semibold"
        >
          <Printer className="w-4 h-4" /> Print / Save as PDF
        </button>
      </div>

      <div className="container mx-auto px-6 pb-12 max-w-3xl font-body text-sm">
        <header className="flex justify-between items-end border-b-2 border-black pb-3 mb-6">
          <div>
            <p className="text-xs uppercase tracking-widest">NAILed IT · Production spec</p>
            <h1 className="text-3xl font-bold font-body">{order.number}</h1>
          </div>
          <div className="text-right text-xs">
            <p>Batch closes {formatShortDate(order.batchCutoff)}</p>
            <p>{order.items.length} set(s)</p>
          </div>
        </header>

        {order.items.map((item, i) => (
          <section key={i} className="mb-10 break-inside-avoid">
            <h2 className="text-lg font-bold font-body mb-3">
              Set {i + 1} of {order.items.length}: {item.design.name}
            </h2>
            <div className="grid grid-cols-[180px_1fr] gap-6">
              <div className="space-y-2">
                {item.design.image ? (
                  <img src={item.design.image} alt="Design reference" className="w-full rounded border border-black/20" />
                ) : (
                  <div className="w-full aspect-square border border-dashed border-black/40 flex items-center justify-center text-xs p-3 text-center">
                    No image: follow the written brief
                  </div>
                )}
                {item.design.perFinger && (
                  <div className="grid grid-cols-5 gap-1">
                    {FINGERS.map((f) => (
                      <figure key={f} className="text-[10px] text-center">
                        {item.design.perFinger?.[f] ? (
                          <img src={item.design.perFinger[f]} alt={`${f} artwork`} className="w-full aspect-[0.62] object-cover rounded" />
                        ) : (
                          <div className="w-full aspect-[0.62] bg-black/5 rounded" />
                        )}
                        <figcaption>{f}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </div>
              <div className="space-y-3">
                <dl className="grid grid-cols-[90px_1fr] gap-y-1">
                  <dt className="font-semibold">Shape</dt>
                  <dd>{capitalize(item.shape)}</dd>
                  <dt className="font-semibold">Length</dt>
                  <dd>{capitalize(item.length)}</dd>
                  <dt className="font-semibold">Finish</dt>
                  <dd>{capitalize(item.finish)}</dd>
                  <dt className="font-semibold">Type</dt>
                  <dd>{item.design.type === "preset" ? "Catalog design" : "Custom design"}</dd>
                </dl>
                <table className="w-full border-collapse text-center">
                  <thead>
                    <tr>
                      <th className="border border-black/30 p-1 text-left">Size</th>
                      {FINGERS.map((f) => (
                        <th key={f} className="border border-black/30 p-1">{f}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(["left", "right"] as const).map((h) => (
                      <tr key={h}>
                        <td className="border border-black/30 p-1 text-left capitalize">{h}</td>
                        {FINGERS.map((f) => {
                          const spare = item.spares.find((s) => s.hand === h && s.finger === f);
                          return (
                            <td key={f} className="border border-black/30 p-1 font-bold text-base">
                              {item.sizes[h][f]}
                              {spare && <span className="block text-[10px] font-normal">+ spare {spare.size}</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {item.design.note && (
                  <div>
                    <p className="font-semibold">Customer brief</p>
                    <p className="whitespace-pre-wrap border border-black/20 rounded p-2">{item.design.note}</p>
                  </div>
                )}
              </div>
            </div>
          </section>
        ))}

        <footer className="border-t border-black/30 pt-3 text-xs space-y-1">
          <p>QC before proof photo: shape symmetry · full cure · colour matches reference · charms secure · sizes labelled.</p>
          <p>Photograph the finished set on a white background in daylight for the customer's proof.</p>
        </footer>
      </div>
    </main>
  );
};

export default SpecSheetPage;

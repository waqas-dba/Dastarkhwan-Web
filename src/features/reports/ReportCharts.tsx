import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { currencyLabel } from "@/lib/format";

/** Recharts lives in this lazy module ONLY — it is loaded when a user opens
 *  Reports, never on the storefront or dashboard bundles (package §17.2). */
export default function ReportCharts({
  daily,
}: {
  daily: { date: string; salesTotal: number; totalOrders: number }[];
}) {
  const data = daily.map((d) => ({ day: d.date.slice(5), sales: d.salesTotal, orders: d.totalOrders }));
  return (
    <div style={{ width: "100%", height: 240 }} aria-hidden>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="rgb(var(--color-line))" />
          <XAxis dataKey="day" tick={{ fontSize: 12, fill: "rgb(var(--color-muted))" }} />
          <YAxis tick={{ fontSize: 12, fill: "rgb(var(--color-muted))" }} width={56} />
          <Tooltip formatter={(v: unknown) => [`${currencyLabel()} ${Number(v).toLocaleString("en-PK")}`, "Sales"]} />
          <Bar dataKey="sales" fill="rgb(var(--color-brand))" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

import "server-only";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthContext, getUserContext } from "@/lib/auth/context";
import { unauthorizedError } from "@/lib/database/errors";
import { jsonError } from "./response";

// Alertas do sino: calculados na hora a partir dos dados da empresa
// (nada é gravado). Cada grupo só aparece para quem tem a permissão de ver.
export type Alert = {
  id: string;
  kind: "overdue" | "due_soon" | "late" | "low_stock" | "pending";
  title: string;
  detail: string;
  date: string | null;
  href: string;
};

const DAY = 86_400_000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const money = (v: unknown) => Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const br = (d: string) => d.slice(0, 10).split("-").reverse().join("/");

export async function listAlerts() {
  try {
    const ctx = await getAuthContext();
    if (!ctx) throw unauthorizedError();
    const userCtx = await getUserContext(ctx.companyId);
    const perms = new Set(userCtx?.permissions ?? []);
    const can = (p: string) => perms.has(p);
    const db = createAdminClient();
    const companyId = ctx.companyId;
    const today = isoDay(new Date());
    const soon = isoDay(new Date(Date.now() + 3 * DAY));
    const alerts: Alert[] = [];
    const tasks: Promise<void>[] = [];

    const titles = (table: "accounts_payable" | "accounts_receivable", label: string, open: string[], href: string, perm: string) => {
      if (!can(perm)) return;
      tasks.push((async () => {
        const { data } = await db.from(table).select("id, code, due_date, updated_amount, status")
          .eq("company_id", companyId).in("status", open).lte("due_date", soon).order("due_date").limit(50);
        for (const r of (data ?? []) as Array<Record<string, unknown>>) {
          const due = String(r.due_date);
          const overdue = due < today;
          alerts.push({
            id: `${table}:${r.id}`, kind: overdue ? "overdue" : "due_soon",
            title: `${label} ${r.code} ${overdue ? "vencida" : due === today ? "vence hoje" : "vence em breve"}`,
            detail: `${money(r.updated_amount)} · vencimento ${br(due)}`, date: due, href,
          });
        }
      })());
    };
    titles("accounts_payable", "Conta a pagar", ["OPEN", "PARTIALLY_PAID", "OVERDUE"], "/app/financeiro/contas-pagar", "accounts_payable.view");
    titles("accounts_receivable", "Conta a receber", ["OPEN", "PARTIALLY_RECEIVED", "OVERDUE"], "/app/financeiro/contas-receber", "accounts_receivable.view");

    if (can("sales_orders.view")) tasks.push((async () => {
      const { data } = await db.from("sales_orders").select("id, code, expected_delivery_at, status")
        .eq("company_id", companyId).in("status", ["approved", "reservation_pending", "reserved", "picking", "ready_to_ship", "partially_shipped"])
        .lt("expected_delivery_at", today).order("expected_delivery_at").limit(30);
      for (const r of (data ?? []) as Array<Record<string, unknown>>) alerts.push({
        id: `so:${r.id}`, kind: "late", title: `Pedido de venda ${r.code} atrasado`,
        detail: `Entrega prevista ${br(String(r.expected_delivery_at))}, ainda não expedido`, date: String(r.expected_delivery_at),
        href: `/app/comercial/pedidos-venda/${r.id}`,
      });
    })());

    if (can("purchase_orders.view")) tasks.push((async () => {
      const { data } = await db.from("purchase_orders").select("id, code, expected_delivery_at, status")
        .eq("company_id", companyId).in("status", ["approved", "sent", "partially_received"])
        .lt("expected_delivery_at", today).order("expected_delivery_at").limit(30);
      for (const r of (data ?? []) as Array<Record<string, unknown>>) alerts.push({
        id: `po:${r.id}`, kind: "late", title: `Pedido de compra ${r.code} atrasado`,
        detail: `Entrega prevista ${br(String(r.expected_delivery_at))}, ainda não recebido`, date: String(r.expected_delivery_at),
        href: "/app/suprimentos/pedidos-compra",
      });
    })());

    if (can("stock.view")) tasks.push((async () => {
      const { data: products } = await db.from("products").select("id, code, name, minimum_stock")
        .eq("company_id", companyId).eq("status", "active").gt("minimum_stock", 0).limit(500);
      const list = (products ?? []) as Array<Record<string, unknown>>;
      if (list.length === 0) return;
      const { data: balances } = await db.from("stock_balances").select("product_id, available")
        .eq("company_id", companyId).in("product_id", list.map((p) => p.id as string));
      const avail = new Map<string, number>();
      for (const b of (balances ?? []) as Array<Record<string, unknown>>)
        avail.set(String(b.product_id), (avail.get(String(b.product_id)) ?? 0) + Number(b.available ?? 0));
      for (const p of list) {
        const qty = avail.get(String(p.id)) ?? 0;
        if (qty < Number(p.minimum_stock)) alerts.push({
          id: `stock:${p.id}`, kind: "low_stock", title: `Estoque baixo: ${p.code} ${p.name}`,
          detail: `Disponível ${qty.toLocaleString("pt-BR")} · mínimo ${Number(p.minimum_stock).toLocaleString("pt-BR")}`, date: null,
          href: "/app/logistica/estoque",
        });
      }
    })());

    if (can("fiscal_documents.view")) tasks.push((async () => {
      const { data } = await db.from("fiscal_documents").select("id, code, status, direction, created_at")
        .eq("company_id", companyId).eq("direction", "SAIDA").in("status", ["READY", "REJECTED"]).order("created_at").limit(30);
      for (const r of (data ?? []) as Array<Record<string, unknown>>) alerts.push({
        id: `nf:${r.id}`, kind: "pending",
        title: r.status === "REJECTED" ? `Nota ${r.code} rejeitada` : `Nota ${r.code} pronta, falta emitir`,
        detail: `Criada em ${br(String(r.created_at))}`, date: String(r.created_at).slice(0, 10),
        href: `/app/fiscal/notas-fiscais/${r.id}`,
      });
    })());

    await Promise.all(tasks);
    const rank = { overdue: 0, late: 1, due_soon: 2, pending: 3, low_stock: 4 } as const;
    alerts.sort((a, b) => rank[a.kind] - rank[b.kind] || String(a.date ?? "").localeCompare(String(b.date ?? "")));
    return NextResponse.json({ success: true, data: alerts });
  } catch (error) {
    return jsonError(error);
  }
}

"use client";

import { useState } from "react";
import { Ban, CheckCircle2, FileText, Lock, PackagePlus, Percent, Send, Truck } from "lucide-react";
import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, dateCol, moneyCol, statusCol, refCol, statusFilter, overdueView, isRowOverdue, statusViews, combineViews } from "@/components/data-table/columns";
import { InfoGrid, MiniTable } from "@/components/resource/DetailLayout";
import { foreignCurrencyItems } from "@/lib/currency-display";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { toast } from "@/components/ui/Toast";
import { useSession } from "@/components/shell/SessionProvider";
import { ReceiveOrderDialog } from "@/components/forms/ReceiveOrderDialog";
import { FormDialog, num } from "@/components/forms/FormDialog";
import { useCached, invalidateCache } from "@/lib/dashboard/client";
import { apiSend } from "@/lib/api-client";
import { useIdNameLookup } from "@/lib/useIdNameLookup";
import { dbStatusCode } from "@/lib/status";
import { formatCurrencyBRL, formatDate, formatDateTime } from "@/lib/format";
import type { PurchaseOrderItemRow, PurchaseOrderRow } from "@/lib/database/schema";

// Pedidos de compra: conduzir o fluxo. O pedido nasce da solicitação
// aprovada ("Gerar pedido de compra") ou da cotação com vencedor — não há
// pedido avulso, para manter a sequência solicitação → cotação → pedido. As ações
// mostradas dependem do status e da permissão; a transição em si é do banco
// (fn_*_purchase_order), que recusa qualquer passo inválido.

type ActionId = "submit" | "approve" | "send" | "invoice" | "close" | "cancel";

const ACTIONS: Record<ActionId, { label: string; path: string; permission: string; statuses: string[]; confirm: string; tone?: "danger"; icon: typeof Send; success: string }> = {
  submit: { label: "Enviar para aprovação", path: "submit", permission: "purchase_orders.update", statuses: ["draft"], confirm: "O pedido segue para aprovação e deixa de ser rascunho.", icon: Send, success: "Pedido enviado para aprovação." },
  approve: { label: "Aprovar", path: "approve", permission: "purchase_orders.approve", statuses: ["pending_approval"], confirm: "Aprovar libera o pedido para ser enviado ao fornecedor.", icon: CheckCircle2, success: "Pedido aprovado." },
  send: { label: "Marcar como enviado ao fornecedor", path: "send", permission: "purchase_orders.update", statuses: ["approved"], confirm: "Registra que o pedido foi enviado ao fornecedor. A partir daí ele aguarda o recebimento.", icon: Truck, success: "Pedido marcado como enviado." },
  invoice: { label: "Lançar NF de entrada", path: "entry-invoices", permission: "fiscal_documents.create", statuses: ["partially_received", "received", "closed"], confirm: "Lança no Fiscal a NF de entrada de cada recebimento confirmado deste pedido (a nota do fornecedor). O que já foi lançado não é duplicado.", icon: FileText, success: "NF de entrada em Fiscal › Notas fiscais." },
  close: { label: "Encerrar", path: "close", permission: "purchase_orders.update", statuses: ["received"], confirm: "Encerra o pedido totalmente recebido.", icon: Lock, success: "Pedido encerrado." },
  cancel: { label: "Cancelar pedido", path: "cancel", permission: "purchase_orders.cancel", statuses: ["draft", "pending_approval", "approved", "sent", "partially_received"], confirm: "O cancelamento não pode ser desfeito. Se algo já foi recebido, o pedido é encerrado.", tone: "danger", icon: Ban, success: "Pedido cancelado." },
};

type Order = PurchaseOrderRow & { items: PurchaseOrderItemRow[] };

function OrderItems({ id }: { id: string }) {
  const order = useCached<Order>(`/api/purchase-orders/${id}`);
  if (order.loading && !order.data) return <p className="px-4 py-3 text-sm text-muted-foreground">Carregando itens...</p>;
  const fx = order.data ? foreignCurrencyItems(order.data.currency_code, order.data.exchange_rate, order.data.total_amount, "Total na moeda original") : [];
  const o = order.data;
  const itemsTotal = (o?.items ?? []).reduce((a, i) => a + Number(i.line_total || 0), 0);
  const freight = Number(o?.freight_cost || 0);
  const discount = Number(o?.discount || 0);
  return (
    <>
    {o && (
      <InfoGrid
        columns={3}
        items={[
          { label: "Entrega prevista", value: formatDate(o.expected_delivery_at) },
          { label: "Entrega agendada", value: o.delivery_scheduled_at ? formatDateTime(o.delivery_scheduled_at) : "Não agendada" },
          { label: "Condição de pagamento", value: o.payment_terms || "—" },
        ]}
      />
    )}
    {fx.length > 0 && <InfoGrid columns={3} items={fx} />}
    <MiniTable<PurchaseOrderItemRow>
      rows={order.data?.items ?? []}
      rowKey={(i) => i.id}
      empty="Sem itens."
      columns={[
        { label: "Item", cell: (i) => i.description },
        { label: "Qtd.", align: "right", cell: (i) => `${Number(i.ordered_quantity)}${i.unit ? ` ${i.unit}` : ""}` },
        { label: "Recebido", align: "right", cell: (i) => Number(i.received_quantity) },
        { label: "Total", align: "right", cell: (i) => formatCurrencyBRL(Number(i.line_total)) },
      ]}
    />
    {o && (
      <dl className="flex flex-col gap-1 border-t border-border-subtle px-4 py-3 text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">Itens</dt><dd className="tabular-nums">{formatCurrencyBRL(itemsTotal)}</dd></div>
        <div className="flex justify-between"><dt className="text-muted-foreground">Frete</dt><dd className="tabular-nums">{formatCurrencyBRL(freight)}</dd></div>
        {discount > 0 && <div className="flex justify-between"><dt className="text-muted-foreground">Desconto</dt><dd className="tabular-nums">− {formatCurrencyBRL(discount)}</dd></div>}
        <div className="flex justify-between font-semibold"><dt>Total do pedido</dt><dd className="tabular-nums">{formatCurrencyBRL(Number(o.total_amount))}</dd></div>
      </dl>
    )}
    </>
  );
}

export default function PedidosCompraPage() {
  const suppliers = useIdNameLookup("/api/suppliers", "legal_name");
  const { can } = useSession();
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState<{ action: ActionId; row: PurchaseOrderRow } | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiving, setReceiving] = useState<string | null>(null);
  const [discounting, setDiscounting] = useState<PurchaseOrderRow | null>(null);

  function reload() {
    invalidateCache("/api/purchase-orders");
    setRefresh((n) => n + 1);
  }

  async function run() {
    if (!pending) return;
    const action = ACTIONS[pending.action];
    setBusy(true);
    try {
      await apiSend(`/api/purchase-orders/${pending.row.id}/${action.path}`, "POST");
      toast.success(action.success);
      setPending(null);
      reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir a ação.");
    } finally {
      setBusy(false);
    }
  }

  const available = (row: PurchaseOrderRow) => {
    const status = dbStatusCode("purchase_orders", String(row.status ?? "")).toLowerCase();
    return (Object.keys(ACTIONS) as ActionId[]).filter((key) => ACTIONS[key].statuses.includes(status) && can(ACTIONS[key].permission));
  };

  return (
    <>
      <ResourceListPage<PurchaseOrderRow>
        title="Pedidos de compra"
        description="Pedidos confirmados com fornecedores, do envio ao recebimento."
        apiPath="/api/purchase-orders"
        searchPlaceholder="Buscar pedido ou fornecedor..."
        refreshToken={refresh}
        columns={[
          codeCol<PurchaseOrderRow>("code", "Pedido"),
          refCol<PurchaseOrderRow>("supplier_id", "Fornecedor", suppliers, { mobile: "meta" }),
          dateCol<PurchaseOrderRow>("issued_at", "Emissão"),
          dateCol<PurchaseOrderRow>("expected_delivery_at", "Entrega prevista", { overdueWhen: (row) => isRowOverdue(row, "expected_delivery_at", ["approved","sent","partially_received"]), mobile: "meta" }),
          moneyCol<PurchaseOrderRow>("total_amount", "Total", { mobile: "meta" }),
          statusCol<PurchaseOrderRow>("purchase_orders"),
        ]}
        filters={[
          combineViews<PurchaseOrderRow>(
            overdueView<PurchaseOrderRow>("expected_delivery_at", ["approved","sent","partially_received"], "Entrega atrasada"),
            statusViews<PurchaseOrderRow>([{ value: "aprovacao", label: "Aguardando aprovação", statuses: ["pending_approval"] }])
          ),
          statusFilter<PurchaseOrderRow>("purchase_orders", "status", { server: true }),
        ]}
        detail={{
          title: (row) => row.code,
          subtitle: (row) => suppliers.get(row.supplier_id) ?? undefined,
          badges: (row) => <StatusBadge entity="purchase_orders" status={row.status} />,
          render: (row) => <OrderItems key={`${row.id}-${refresh}`} id={row.id} />,
          actions: (row) => {
            const list = available(row);
            const status = dbStatusCode("purchase_orders", String(row.status ?? "")).toLowerCase();
            const canReceive = ["sent", "partially_received"].includes(status) && can("purchase_receipts.create");
            // Desconto só antes da aprovação (rascunho ou aguardando aprovação).
            const canDiscount = ["draft", "pending_approval"].includes(status) && can("purchase_orders.update");
            if (list.length === 0 && !canReceive && !canDiscount) return null;
            return (
              <div className="flex flex-wrap gap-2">
                {canDiscount && (
                  <Button size="sm" variant="secondary" onClick={() => setDiscounting(row)}>
                    <Percent size={14} aria-hidden /> Desconto
                  </Button>
                )}
                {canReceive && (
                  <Button size="sm" onClick={() => setReceiving(row.id)}>
                    <PackagePlus size={14} aria-hidden /> Receber mercadoria
                  </Button>
                )}
                {list.map((key) => {
                  const a = ACTIONS[key];
                  const Icon = a.icon;
                  return (
                    <Button key={key} size="sm" variant={a.tone === "danger" ? "ghost" : key === list[0] ? "primary" : "secondary"} className={a.tone === "danger" ? "text-danger-fg" : undefined} onClick={() => setPending({ action: key, row })}>
                      <Icon size={14} aria-hidden /> {a.label}
                    </Button>
                  );
                })}
              </div>
            );
          },
        }}
        emptyDescription="O pedido nasce em Suprimentos › Solicitação de compra (Gerar pedido de compra) ou em Cotações, depois de escolher o fornecedor vencedor."
      />
      {discounting && (
        <FormDialog
          open
          size="sm"
          onOpenChange={(o) => !o && setDiscounting(null)}
          title={`Desconto do pedido ${discounting.code}`}
          description="Desconto sobre o total do pedido, além do desconto de cada item. Pode ser alterado enquanto o pedido está em rascunho ou aguardando aprovação."
          submitLabel="Salvar desconto"
          initial={{ discount: Number(discounting.discount ?? 0) ? String(Number(discounting.discount)) : "" }}
          fields={[{ key: "discount", label: "Desconto (R$)", type: "money", help: "Deixe em branco ou 0 para tirar o desconto." }]}
          path={`/api/purchase-orders/${discounting.id}/discount`}
          toBody={(v) => ({ discount: num(v.discount) })}
          onCreated={() => {
            toast.success("Desconto do pedido atualizado.");
            setDiscounting(null);
            reload();
          }}
        />
      )}
      <ReceiveOrderDialog
        key={receiving ?? "none"}
        open={receiving !== null}
        orderId={receiving}
        onOpenChange={(o) => !o && setReceiving(null)}
        onDone={() => {
          setReceiving(null);
          toast.success("Recebimento registrado.");
          reload();
        }}
      />
      {pending && (
        <ConfirmDialog
          open
          title={`${ACTIONS[pending.action].label}?`}
          description={`${pending.row.code}: ${ACTIONS[pending.action].confirm}`}
          confirmLabel={ACTIONS[pending.action].label}
          cancelLabel="Voltar"
          tone={ACTIONS[pending.action].tone === "danger" ? "danger" : "default"}
          loading={busy}
          onConfirm={run}
          onCancel={() => setPending(null)}
        />
      )}
    </>
  );
}

"use client";

import { useCallback, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { toast } from "@/components/ui/Toast";
import { apiSend } from "@/lib/api-client";
import { Button } from "@/components/ui/Button";
import { useSession } from "@/components/shell/SessionProvider";
import { invalidateCache } from "@/lib/dashboard/client";
import { EditBomDialog, NewBomDialog } from "@/components/production/ProductionDialogs";
import { WorkflowActions, type WorkflowAction } from "@/components/forms/WorkflowActions";
import { dbStatusCode } from "@/lib/status";
import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, dateCol, numberCol, statusCol, refCol, statusFilter } from "@/components/data-table/columns";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useIdNameLookup } from "@/lib/useIdNameLookup";
import type { ProductBomRow } from "@/lib/database/schema";

const BOM_ACTIONS: WorkflowAction[] = [
  { id: "activate", label: "Ativar", path: "activate", permission: "production_boms.approve", statuses: ["draft"], confirm: "A estrutura passa a valer para novas ordens de produção.", success: "Estrutura vigente." },
  { id: "obsolete", label: "Tornar obsoleta", path: "obsolete", permission: "production_boms.approve", statuses: ["active"], confirm: "Novas ordens não usam mais esta estrutura.", success: "Estrutura obsoleta.", tone: "danger" },
];

export default function EstruturasPage() {
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const reload = () => {
    invalidateCache("/api/product-boms");
    setRefresh((n) => n + 1);
  };
  const products = useIdNameLookup("/api/products");
  const [editing, setEditing] = useState<{ id: string; productId: string } | null>(null);
  const [deleting, setDeleting] = useState<{ row: ProductBomRow; close: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const closeEdit = useCallback(() => setEditing(null), []);
  const onEditOpenChange = useCallback((o: boolean) => {
    if (!o) setEditing(null);
  }, []);

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiSend(`/api/product-boms/${deleting.row.id}`, "DELETE");
      toast.success("Estrutura excluída.");
      deleting.close();
      setDeleting(null);
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível excluir.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <ResourceListPage<ProductBomRow>
      title="Estruturas de produto (BOM)"
      description="Fichas técnicas por produto e versão — base das ordens de produção."
      apiPath="/api/product-boms"
      refreshToken={refresh}
      actions={
        can("production_boms.create") ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden /> Nova estrutura
          </Button>
        ) : undefined
      }
      searchPlaceholder="Buscar estrutura ou produto..."
      columns={[
        codeCol<ProductBomRow>("code", "Estrutura"),
        refCol<ProductBomRow>("product_id", "Produto", products, { mobile: "meta" }),
        numberCol<ProductBomRow>("version", "Versão", { digits: 0, width: "5rem" }),
        numberCol<ProductBomRow>("reference_quantity", "Qtd. referência"),
        dateCol<ProductBomRow>("valid_from", "Vigência"),
        statusCol<ProductBomRow>("product_boms"),
      ]}
      filters={[statusFilter<ProductBomRow>("product_boms", "status", { server: true })]}
      detail={{
        actions: (row, close) => {
          const st = dbStatusCode("product_boms", String(row.status ?? "")).toLowerCase();
          return (
            <div className="flex flex-wrap gap-2">
              {can("production_boms.update") && ["draft", "active"].includes(st) && (
                <Button size="sm" variant="secondary" onClick={() => { close(); setEditing({ id: row.id, productId: String(row.product_id ?? "") }); }}>
                  <Pencil size={14} aria-hidden /> Editar
                </Button>
              )}
              <WorkflowActions base="/api/product-boms" id={row.id} status={st} actions={BOM_ACTIONS} onDone={reload} />
              {can("production_boms.delete") && (
                <Button size="sm" variant="danger" onClick={() => setDeleting({ row, close })}>
                  <Trash2 size={14} aria-hidden /> Excluir
                </Button>
              )}
            </div>
          );
        },
        title: (row) => row.code,
        subtitle: (row) => products.get(row.product_id) ?? undefined,
        badges: (row) => <StatusBadge entity="product_boms" status={row.status} />,
      }}
      emptyDescription="Crie a primeira estrutura pelo botão Nova estrutura."
    />
    <EditBomDialog bomId={editing?.id ?? null} productId={editing?.productId ?? ""} onOpenChange={onEditOpenChange} onSaved={() => { closeEdit(); reload(); }} />
    <ConfirmDialog
      open={!!deleting}
      title={`Excluir ${deleting?.row.code ?? "estrutura"}?`}
      description="A estrutura e os componentes são apagados. Estrutura já usada em ordem de produção não pode ser excluída: torne-a obsoleta."
      confirmLabel="Excluir"
      tone="danger"
      loading={busy}
      onConfirm={confirmDelete}
      onCancel={() => setDeleting(null)}
    />
    <NewBomDialog open={creating} onOpenChange={setCreating} onCreated={() => { setCreating(false); reload(); }} />
    </>
  );
}

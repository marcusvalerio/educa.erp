"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useSession } from "@/components/shell/SessionProvider";
import { invalidateCache } from "@/lib/dashboard/client";
import { ConfirmDialog } from "@/components/ui/Dialog";
import { toast } from "@/components/ui/Toast";
import { apiSend } from "@/lib/api-client";
import { SimpleCreateDialog } from "@/components/forms/simple-forms";
import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, textCol, statusCol } from "@/components/data-table/columns";
import type { FiscalNcmRow } from "@/lib/database/schema";

export default function NcmPage() {
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [deleting, setDeleting] = useState<{ row: FiscalNcmRow; close: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = () => {
    invalidateCache("/api/fiscal-ncms");
    setRefresh((n) => n + 1);
  };

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await apiSend(`/api/fiscal-ncms/${deleting.row.id}`, "DELETE");
      toast.success("NCM excluído.");
      deleting.close();
      setDeleting(null);
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível excluir o NCM.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <ResourceListPage<FiscalNcmRow>
      title="Classificação NCM"
      description="Nomenclatura Comum do Mercosul para a classificação fiscal dos produtos."
      apiPath="/api/fiscal-ncms"
      refreshToken={refresh}
      actions={
        can("fiscal_ncms.create") ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden /> Novo NCM
          </Button>
        ) : undefined
      }
      searchPlaceholder="Buscar NCM ou descrição..."
      columns={[
        codeCol<FiscalNcmRow>("code", "NCM"),
        textCol<FiscalNcmRow>("description", "Descrição", { mobile: "meta" }),
        statusCol<FiscalNcmRow>(undefined),
      ]}
      detail={{
        title: (row) => row.code,
        subtitle: (row) => row.description,
        actions: (row, close) =>
          can("fiscal_ncms.delete") ? (
            <Button variant="secondary" size="sm" onClick={() => setDeleting({ row, close })}>
              <Trash2 size={14} aria-hidden /> Excluir
            </Button>
          ) : null,
      }}
      emptyDescription="Crie o primeiro pelo botão Novo NCM."
    />
    <ConfirmDialog
      open={!!deleting}
      title={`Excluir o NCM ${deleting?.row.code ?? ""}?`}
      description="A exclusão não pode ser desfeita e fica registrada na auditoria. NCM em uso em regra fiscal, produto ou nota não pode ser excluído: nesse caso, inative."
      confirmLabel="Excluir"
      tone="danger"
      loading={busy}
      onConfirm={confirmDelete}
      onCancel={() => setDeleting(null)}
    />
    <SimpleCreateDialog form="fiscalNcms" open={creating} onOpenChange={setCreating} onCreated={() => { setCreating(false); reload(); }} />
    </>
  );
}

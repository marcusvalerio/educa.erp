"use client";

import { useState } from "react";
import Link from "next/link";
import { FilePlus2, FileText } from "lucide-react";
import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, dateCol, moneyCol, refCol, textCol } from "@/components/data-table/columns";
import { Button } from "@/components/ui/Button";
import { FormDialog } from "@/components/forms/FormDialog";
import { toast } from "@/components/ui/Toast";
import { useSession } from "@/components/shell/SessionProvider";
import { useCached, invalidateCache } from "@/lib/dashboard/client";
import { apiSend } from "@/lib/api-client";
import { useIdNameLookup } from "@/lib/useIdNameLookup";

// Central de NF de entrada: os recebimentos confirmados das compras, com a
// nota do fornecedor a lançar no Fiscal. A conta a pagar não depende daqui
// (nasce do recebimento); esta tela organiza só a parte fiscal.

type Row = {
  id: string;
  code: string;
  purchase_order_id: string;
  supplier_id: string;
  received_at: string;
  document_number: string | null;
  document_series: string | null;
  access_key: string | null;
  order_code: string | null;
  amount: number;
  situation: "A lançar" | "Lançada";
  fiscal_document_id: string | null;
  fiscal_document_label: string | null;
  fiscal_document_status: string | null;
};

type Readiness = { hasEstablishment: boolean; hasEntryNature: boolean };

export default function NotasEntradaPage() {
  const suppliers = useIdNameLookup("/api/suppliers", "legal_name");
  const { can } = useSession();
  const readiness = useCached<Readiness>("/api/entry-invoices/readiness");
  const [refresh, setRefresh] = useState(0);
  const [generating, setGenerating] = useState<{ row: Row; close?: () => void } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const canCreate = can("fiscal_documents.create");
  const ready = readiness.data ? readiness.data.hasEstablishment && readiness.data.hasEntryNature : true;

  function reload() {
    invalidateCache("/api/entry-invoices");
    invalidateCache("/api/fiscal-documents");
    setRefresh((n) => n + 1);
  }

  async function generateMany(rows: Row[], clear: () => void) {
    const pending = rows.filter((r) => r.situation === "A lançar");
    if (pending.length === 0) return toast.error("As notas selecionadas já foram lançadas.");
    setBulkBusy(true);
    const failures: string[] = [];
    for (const r of pending) {
      try {
        await apiSend(`/api/purchase-receipts/${r.id}/entry-invoice`, "POST", {});
      } catch (e) {
        failures.push(`${r.code}: ${e instanceof Error ? e.message : "erro"}`);
      }
    }
    setBulkBusy(false);
    const ok = pending.length - failures.length;
    if (ok > 0) toast.success(`${ok} NF${ok > 1 ? "s" : ""} de entrada lançada${ok > 1 ? "s" : ""}.`);
    if (failures.length > 0) toast.error(`Não lançadas: ${failures.join(" · ")}`);
    clear();
    reload();
  }

  const missing = readiness.data
    ? [!readiness.data.hasEstablishment && "o estabelecimento fiscal da empresa", !readiness.data.hasEntryNature && "uma natureza de operação de entrada"].filter(Boolean)
    : [];

  return (
    <>
      <ResourceListPage<Row>
        title="Notas de entrada"
        description="Recebimentos de compra confirmados e a NF de entrada de cada um: a nota do fornecedor lançada no Fiscal."
        apiPath="/api/entry-invoices"
        refreshToken={refresh}
        searchPlaceholder="Buscar recebimento, pedido ou nota do fornecedor..."
        extraSearchText={(r) => [r.order_code, r.document_number, r.access_key, suppliers.get(r.supplier_id)].filter(Boolean).join(" ")}
        summary={
          missing.length > 0 ? (
            <div className="rounded-md bg-warning-soft px-4 py-3 text-sm text-warning-fg">
              Para gerar NF de entrada, cadastre {missing.join(" e ")} em{" "}
              <Link href="/app/fiscal/configuracao" className="font-medium underline">Fiscal › Configuração NF-e</Link>.
            </div>
          ) : undefined
        }
        columns={[
          codeCol<Row>("code", "Recebimento"),
          textCol<Row>("order_code", "Pedido", { width: "7rem" }),
          refCol<Row>("supplier_id", "Fornecedor", suppliers, { mobile: "meta" }),
          dateCol<Row>("received_at", "Recebido em"),
          textCol<Row>("document_number", "NF do fornecedor", { cell: (r) => (r.document_number ? `${r.document_number}${r.document_series ? ` / ${r.document_series}` : ""}` : "—") }),
          moneyCol<Row>("amount", "Valor recebido", { mobile: "meta" }),
          textCol<Row>("situation", "NF de entrada", {
            mobile: "badge",
            cell: (r) =>
              r.fiscal_document_id ? (
                <Link href={`/app/fiscal/notas-fiscais/${r.fiscal_document_id}`} className="font-medium text-success-fg underline-offset-2 hover:underline">
                  Lançada{r.fiscal_document_label ? ` · ${r.fiscal_document_label}` : ""}
                </Link>
              ) : (
                <span className="font-medium text-warning-fg">A lançar</span>
              ),
          }),
        ]}
        filters={[
          {
            id: "view",
            label: "Situação",
            kind: "view",
            options: [
              { value: "a-lancar", label: "A lançar" },
              { value: "lancadas", label: "Lançadas" },
            ],
            predicate: (r, v) => (v === "a-lancar" ? r.situation === "A lançar" : v === "lancadas" ? r.situation === "Lançada" : true),
          },
        ]}
        rowActions={(r) =>
          r.situation === "A lançar" && canCreate && ready ? (
            <Button size="xs" variant="secondary" onClick={() => setGenerating({ row: r })}>
              <FilePlus2 size={13} aria-hidden /> Gerar NF
            </Button>
          ) : null
        }
        bulkActions={
          canCreate && ready
            ? (rows, clear) => (
                <Button size="xs" loading={bulkBusy} onClick={() => generateMany(rows, clear)}>
                  <FilePlus2 size={13} aria-hidden /> Gerar NF das selecionadas
                </Button>
              )
            : undefined
        }
        detail={{
          title: (r) => r.code,
          subtitle: (r) => suppliers.get(r.supplier_id) ?? undefined,
          actions: (r, close) =>
            r.fiscal_document_id ? (
              <Button size="sm" variant="secondary" asChild>
                <Link href={`/app/fiscal/notas-fiscais/${r.fiscal_document_id}`}>
                  <FileText size={14} aria-hidden /> Abrir NF de entrada
                </Link>
              </Button>
            ) : canCreate && ready ? (
              <Button size="sm" onClick={() => setGenerating({ row: r, close })}>
                <FilePlus2 size={14} aria-hidden /> Gerar NF de entrada
              </Button>
            ) : null,
        }}
        emptyDescription="Os recebimentos de compra aparecem aqui quando são confirmados em Logística › Recebimento."
      />
      {generating && (
        <FormDialog
          open
          size="sm"
          onOpenChange={(o) => !o && setGenerating(null)}
          title={`NF de entrada do ${generating.row.code}`}
          description="Confira os dados da nota do fornecedor. Os itens e valores vêm do recebimento; a nota fica em Fiscal › Notas fiscais."
          submitLabel="Gerar NF de entrada"
          initial={{
            documentNumber: generating.row.document_number ?? "",
            documentSeries: generating.row.document_series ?? "",
            accessKey: generating.row.access_key ?? "",
          }}
          fields={[
            { key: "documentNumber", label: "Número da NF do fornecedor", type: "text" },
            { key: "documentSeries", label: "Série", type: "text" },
            { key: "accessKey", label: "Chave de acesso", type: "text", help: "44 dígitos. Opcional.", maxLength: 54 },
          ]}
          validate={(v) => {
            const key = String(v.accessKey ?? "").replace(/\s/g, "");
            return key && !/^\d{44}$/.test(key) ? "A chave de acesso tem 44 dígitos." : null;
          }}
          path={`/api/purchase-receipts/${generating.row.id}/entry-invoice`}
          toBody={(v) => ({ documentNumber: String(v.documentNumber ?? ""), documentSeries: String(v.documentSeries ?? ""), accessKey: String(v.accessKey ?? "") })}
          onCreated={() => {
            toast.success("NF de entrada lançada em Fiscal › Notas fiscais.");
            generating.close?.();
            setGenerating(null);
            reload();
          }}
        />
      )}
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, FileText } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Alert } from "@/components/ui/Feedback";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useBreadcrumbTail } from "@/components/shell/Breadcrumbs";
import { formatCurrencyBRL, formatDate } from "@/lib/format";

type Item = {
  id: string;
  description: string | null;
  ncm_code: string | null;
  cfop_code: string | null;
  unit: string | null;
  quantity: number | string;
  unit_price: number | string;
  discount: number | string | null;
  total_amount?: number | string | null;
};
type Doc = Record<string, unknown> & {
  id: string;
  code: string;
  direction: "ENTRADA" | "SAIDA";
  type: string;
  status: string;
  number: number | null;
  series: string | null;
  access_key: string | null;
  issue_date: string | null;
  total_amount: number | string | null;
  notes: string | null;
  supplier_id: string | null;
  customer_id: string | null;
  items: Item[];
};

const n = (v: unknown) => Number(v ?? 0) || 0;

// Visualização de um documento fiscal (entrada ou saída), sem depender do XML autorizado.
export default function FiscalDocumentPage() {
  const { id } = useParams<{ id: string }>();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [party, setParty] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useBreadcrumbTail(doc?.code ?? "Documento");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/fiscal-documents/${id}`, { cache: "no-store" })
      .then(async (res) => {
        const body = (await res.json().catch(() => ({}))) as { data?: Doc; error?: { message?: string } };
        if (!res.ok || !body.data) throw new Error(body.error?.message ?? "Não foi possível carregar o documento.");
        if (cancelled) return;
        setDoc(body.data);
        const isIn = body.data.direction === "ENTRADA";
        const partyId = isIn ? body.data.supplier_id : body.data.customer_id;
        if (partyId) {
          const r = await fetch(`/api/${isIn ? "suppliers" : "customers"}/${partyId}`, { cache: "no-store" });
          const p = (await r.json().catch(() => ({}))) as { data?: Record<string, unknown> };
          const name = p.data?.legal_name ?? p.data?.name ?? p.data?.trade_name;
          if (!cancelled && name) setParty(String(name));
        }
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Não foi possível carregar o documento."));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const isIn = doc?.direction === "ENTRADA";
  const items = doc?.items ?? [];
  const lineTotal = (i: Item) => (i.total_amount != null ? n(i.total_amount) : n(i.quantity) * n(i.unit_price) - n(i.discount));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm" variant="ghost">
          <Link href={isIn ? "/app/fiscal/notas-entrada" : "/app/fiscal/notas-fiscais"}>
            <ArrowLeft size={14} aria-hidden /> {isIn ? "Notas de entrada" : "Documentos fiscais"}
          </Link>
        </Button>
        <span className="flex-1" />
        {doc?.status?.toUpperCase() === "AUTHORIZED" && (
          <Button asChild size="sm" variant="secondary">
            <Link href={`/app/fiscal/notas-fiscais/${id}/danfe`}>
              <FileText size={14} aria-hidden /> DANFE
            </Link>
          </Button>
        )}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {!doc && !error && <p className="text-sm text-muted-foreground">Carregando…</p>}

      {doc && (
        <>
          <Panel>
            <PanelHeader
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {doc.code} · {isIn ? "NF de entrada" : "NF de saída"} <StatusBadge entity="fiscal_documents" status={doc.status} />
                </span>
              }
              description={party ?? undefined}
            />
            <PanelBody>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-muted-foreground">{isIn ? "Fornecedor" : "Cliente"}</dt>
                  <dd>{party ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Número / série</dt>
                  <dd>{doc.number ? `${doc.number}${doc.series ? ` / ${doc.series}` : ""}` : isIn ? "do fornecedor" : "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Emissão</dt>
                  <dd>{doc.issue_date ? formatDate(doc.issue_date) : "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Total</dt>
                  <dd className="font-semibold">{formatCurrencyBRL(n(doc.total_amount))}</dd>
                </div>
                {doc.access_key && (
                  <div className="col-span-2 sm:col-span-4">
                    <dt className="text-muted-foreground">Chave de acesso</dt>
                    <dd className="font-mono break-all">{doc.access_key}</dd>
                  </div>
                )}
                {doc.notes && (
                  <div className="col-span-2 sm:col-span-4">
                    <dt className="text-muted-foreground">Observações</dt>
                    <dd className="whitespace-pre-line">{doc.notes}</dd>
                  </div>
                )}
              </dl>
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader title={`Itens (${items.length})`} />
            <PanelBody className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Descrição</th>
                    <th className="py-1 pr-3 font-medium">NCM</th>
                    <th className="py-1 pr-3 font-medium">CFOP</th>
                    <th className="py-1 pr-3 text-right font-medium">Qtd.</th>
                    <th className="py-1 pr-3 text-right font-medium">Unitário</th>
                    <th className="py-1 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="py-1.5 pr-3">{i.description ?? "—"}</td>
                      <td className="py-1.5 pr-3 font-mono">{i.ncm_code === "00000000" ? "não informado" : (i.ncm_code ?? "—")}</td>
                      <td className="py-1.5 pr-3 font-mono">{i.cfop_code ?? "—"}</td>
                      <td className="py-1.5 pr-3 text-right">
                        {n(i.quantity).toLocaleString("pt-BR")} {i.unit ?? ""}
                      </td>
                      <td className="py-1.5 pr-3 text-right">{formatCurrencyBRL(n(i.unit_price))}</td>
                      <td className="py-1.5 text-right">{formatCurrencyBRL(lineTotal(i))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </PanelBody>
          </Panel>
        </>
      )}
    </div>
  );
}

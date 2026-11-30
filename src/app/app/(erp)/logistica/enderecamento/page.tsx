"use client";

import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, textCol, statusCol } from "@/components/data-table/columns";
import { InfoGrid, MiniTable } from "@/components/resource/DetailLayout";
import { useCached } from "@/lib/dashboard/client";
import { useLabelLookup, productLabel } from "@/lib/useIdNameLookup";
import type { LocalEstoque } from "@/lib/cadastros/types";
import type { StockBalanceRow } from "@/lib/database/schema";

const qty = (n: unknown) => Number(n ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

// Produtos guardados no endereço: o saldo por local (stock_balances).
function LocationProducts({ location, products }: { location: LocalEstoque; products: Map<string, string> }) {
  const balances = useCached<StockBalanceRow[]>(`/api/stock-balances?locationId=${location.id}`);
  const rows = (balances.data ?? []).filter((b) => Number(b.on_hand) > 0);
  return (
    <>
      <InfoGrid
        columns={3}
        items={[
          { label: "Armazém", value: location.armazem || "—" },
          { label: "Zona / corredor", value: [location.area, location.rua].filter(Boolean).join(" / ") || "—" },
          { label: "Prateleira / nível / posição", value: [location.modulo, location.nivel, location.posicao].filter(Boolean).join(" / ") || "—" },
        ]}
      />
      {balances.loading && !balances.data ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Carregando produtos...</p>
      ) : (
        <MiniTable<StockBalanceRow>
          rows={rows}
          rowKey={(b) => b.id}
          empty="Nenhum produto com saldo neste endereço."
          columns={[
            { label: "Produto", cell: (b) => products.get(b.product_id) ?? "Produto" },
            { label: "Em estoque", align: "right", cell: (b) => qty(b.on_hand) },
            { label: "Reservado", align: "right", cell: (b) => qty(b.reserved) },
            { label: "Disponível", align: "right", cell: (b) => qty(b.available) },
          ]}
        />
      )}
    </>
  );
}

// /api/warehouse-locations devolve o local já mapeado para o cadastro
// (warehouseLocationFromRow: codigoLocal, descricao, area, rua...), não a
// linha crua do banco. As colunas leem esses campos; serverSortKey aponta
// para a coluna do banco, que é a que a ordenação no servidor entende.
export default function EnderecamentoPage() {
  const products = useLabelLookup("/api/products", productLabel);
  return (
    <ResourceListPage<LocalEstoque>
      title="Endereçamento de estoque"
      description="Locais de armazenagem por armazém, corredor, prateleira e nível."
      apiPath="/api/warehouse-locations"
      searchPlaceholder="Buscar endereço, zona ou corredor..."
      columns={[
        codeCol<LocalEstoque>("codigoLocal", "Endereço", { serverSortKey: "code" }),
        textCol<LocalEstoque>("descricao", "Nome", { mobile: "meta", serverSortKey: "name" }),
        textCol<LocalEstoque>("armazem", "Armazém", { mobile: "meta", serverSortKey: "warehouse" }),
        textCol<LocalEstoque>("finalidade", "Finalidade", { mobile: "meta", serverSortKey: "purpose" }),
        textCol<LocalEstoque>("area", "Zona", { width: "6rem", serverSortKey: "zone" }),
        textCol<LocalEstoque>("rua", "Corredor", { width: "6rem", serverSortKey: "aisle" }),
        textCol<LocalEstoque>("modulo", "Prateleira", { width: "6rem", serverSortKey: "rack" }),
        textCol<LocalEstoque>("nivel", "Nível", { width: "6rem", serverSortKey: "level" }),
        statusCol<LocalEstoque>(undefined),
      ]}
      detail={{
        title: (row) => row.codigoLocal,
        subtitle: (row) => row.descricao,
        render: (row) => <LocationProducts key={row.id} location={row} products={products} />,
      }}
      emptyDescription="Quando houver locais cadastrados em Cadastros › Locais de estoque, eles aparecem aqui."
    />
  );
}

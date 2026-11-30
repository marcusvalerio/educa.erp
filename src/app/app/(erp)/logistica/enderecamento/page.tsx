"use client";

import { ResourceListPage } from "@/components/resource/ResourceListPage";
import { codeCol, textCol, statusCol } from "@/components/data-table/columns";
import type { LocalEstoque } from "@/lib/cadastros/types";

// /api/warehouse-locations devolve o local já mapeado para o cadastro
// (warehouseLocationFromRow: codigoLocal, descricao, area, rua...), não a
// linha crua do banco. As colunas leem esses campos; serverSortKey aponta
// para a coluna do banco, que é a que a ordenação no servidor entende.
export default function EnderecamentoPage() {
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
      }}
      emptyDescription="Quando houver locais cadastrados em Cadastros › Locais de estoque, eles aparecem aqui."
    />
  );
}

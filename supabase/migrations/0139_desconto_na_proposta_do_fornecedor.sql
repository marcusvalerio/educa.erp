-- 0139 — Desconto no total da proposta do fornecedor (Suprimentos › Cotações).
-- O desconto por item já existia (purchase_quote_items.discount), mas a
-- proposta não tinha onde guardar um desconto sobre o total ("5% no pedido").
-- 1) purchase_quote_suppliers.discount (padrão 0).
-- 2) fn_add_quote_supplier_response ganha p_discount (com padrão 0; a versão
--    antiga, sem ele, é removida para não haver duas assinaturas).
-- 3) fn_create_purchase_order_from_quote leva esse desconto para o pedido
--    (purchase_orders.discount), que já entra no total do pedido (0016).
-- Pode rodar de novo.

alter table public.purchase_quote_suppliers
  add column if not exists discount numeric(14, 4) not null default 0;
alter table public.purchase_quote_suppliers drop constraint if exists purchase_quote_suppliers_discount_non_negative;
alter table public.purchase_quote_suppliers
  add constraint purchase_quote_suppliers_discount_non_negative check (discount >= 0);
comment on column public.purchase_quote_suppliers.discount is
  'Desconto sobre o total da proposta (R$), além do desconto de cada item. Vai para purchase_orders.discount ao gerar o pedido.';

drop function if exists public.fn_add_quote_supplier_response(uuid, text, numeric, integer, date, jsonb);

create or replace function public.fn_add_quote_supplier_response(
  p_quote_supplier_id uuid,
  p_payment_terms text,
  p_freight_cost numeric,
  p_delivery_days integer,
  p_valid_until date,
  p_items jsonb,
  p_discount numeric default 0
)
returns public.purchase_quote_suppliers
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_qs public.purchase_quote_suppliers;
  v_quote public.purchase_quotes;
  v_item jsonb;
begin
  if coalesce(p_discount, 0) < 0 then
    raise exception 'O desconto não pode ser negativo.' using errcode = 'P0001';
  end if;

  select * into v_qs from public.purchase_quote_suppliers where id = p_quote_supplier_id;
  if not found then
    raise exception 'Proposta de fornecedor não encontrada.' using errcode = 'P0002';
  end if;

  if not public.has_permission(v_qs.company_id, 'purchase_quotes.update') then
    raise exception 'Permissão negada (purchase_quotes.update).' using errcode = '42501';
  end if;

  select * into v_quote from public.purchase_quotes where id = v_qs.quote_id;
  if v_quote.status not in ('draft', 'sent') then
    raise exception 'Só é possível registrar proposta em uma cotação aberta (status atual: %).', v_quote.status using errcode = 'P0001';
  end if;

  delete from public.purchase_quote_items where quote_supplier_id = p_quote_supplier_id;

  if p_items is not null then
    for v_item in select * from jsonb_array_elements(p_items)
    loop
      insert into public.purchase_quote_items (company_id, quote_supplier_id, product_id, description, quantity, unit_price, discount, notes)
      values (
        v_qs.company_id,
        p_quote_supplier_id,
        nullif(v_item->>'product_id', '')::uuid,
        v_item->>'description',
        (v_item->>'quantity')::numeric,
        (v_item->>'unit_price')::numeric,
        coalesce((v_item->>'discount')::numeric, 0),
        nullif(v_item->>'notes', '')
      );
    end loop;
  end if;

  update public.purchase_quote_suppliers
  set status = 'responded', payment_terms = p_payment_terms, freight_cost = p_freight_cost,
      delivery_days = p_delivery_days, valid_until = p_valid_until,
      discount = coalesce(p_discount, 0)
  where id = p_quote_supplier_id
  returning * into v_qs;

  update public.purchase_quotes set status = 'sent' where id = v_qs.quote_id and status = 'draft';

  return v_qs;
end;
$$;
revoke all on function public.fn_add_quote_supplier_response(uuid, text, numeric, integer, date, jsonb, numeric) from public, anon;
grant execute on function public.fn_add_quote_supplier_response(uuid, text, numeric, integer, date, jsonb, numeric) to authenticated;

create or replace function public.fn_create_purchase_order_from_quote(p_quote_id uuid)
returns public.purchase_orders
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_quote public.purchase_quotes;
  v_win public.purchase_quote_suppliers;
  v_order public.purchase_orders;
  v_items jsonb;
begin
  select * into v_quote from public.purchase_quotes where id = p_quote_id;
  if not found then
    raise exception 'Cotação não encontrada.' using errcode = 'P0002';
  end if;
  if not public.has_permission(v_quote.company_id, 'purchase_orders.create') then
    raise exception 'Permissão negada (purchase_orders.create).' using errcode = '42501';
  end if;

  select * into v_order from public.purchase_orders
  where company_id = v_quote.company_id and purchase_quote_id = v_quote.id and status <> 'cancelled'
  order by created_at desc limit 1;
  if found then
    return v_order;
  end if;

  select * into v_win from public.purchase_quote_suppliers where quote_id = v_quote.id and status = 'selected' limit 1;
  if not found then
    raise exception 'Escolha o fornecedor vencedor da cotação antes de gerar o pedido.' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.purchase_quote_items where quote_supplier_id = v_win.id and quantity > 0 and product_id is null) then
    raise exception 'Na proposta vencedora há item sem produto cadastrado: ligue cada item a um produto para gerar o pedido.' using errcode = 'P0001';
  end if;

  select jsonb_agg(jsonb_build_object(
           'product_id', i.product_id,
           'description', coalesce(i.description, p.name),
           'unit', p.unit,
           'quantity', i.quantity,
           'unit_price', i.unit_price,
           'discount', coalesce(i.discount, 0),
           'notes', i.notes) order by i.created_at)
    into v_items
  from public.purchase_quote_items i
  join public.products p on p.id = i.product_id
  where i.quote_supplier_id = v_win.id and i.quantity > 0;
  if v_items is null then
    raise exception 'A proposta vencedora não tem itens com quantidade e preço. Registre a resposta do fornecedor.' using errcode = 'P0001';
  end if;

  v_order := public.fn_create_purchase_order(
    v_quote.company_id, v_win.supplier_id, v_items, v_quote.purchase_request_id, v_quote.id,
    v_win.payment_terms, coalesce(v_win.freight_cost, 0), coalesce(v_win.discount, 0),
    case when v_win.delivery_days is not null then current_date + v_win.delivery_days end,
    'Gerado da cotação ' || v_quote.code);
  return v_order;
end;
$$;
revoke all on function public.fn_create_purchase_order_from_quote(uuid) from public, anon;
grant execute on function public.fn_create_purchase_order_from_quote(uuid) to authenticated;

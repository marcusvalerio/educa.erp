-- 0142 — Conta a pagar da compra com o valor certo.
-- A função no banco era a da 0108: valor = aceito × preço, sem frete (a 0133
-- nunca foi aplicada) e sem nenhum desconto. Agora:
--   * cada item recebido entra líquido do seu desconto (proporcional ao aceito);
--   * o 1º recebimento do pedido leva o frete e o desconto do pedido;
--   * o título nunca fica negativo.
-- Também aplica as travas pendentes da 0133 (total de pedido/orçamento de
-- venda não negativo) e gera a conta a pagar dos recebimentos confirmados que
-- ficaram sem (anteriores à 0108), exceto quando já há conta lançada à mão
-- com o número da nota do recebimento. Títulos existentes não são alterados.
-- Pode rodar de novo.

create or replace function public.fn_payable_from_receipt_internal(p_receipt_id uuid)
returns public.accounts_payable
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_receipt public.purchase_receipts;
  v_order public.purchase_orders;
  v_payable public.accounts_payable;
  v_amount numeric;
  v_days integer[];
  v_n integer;
  v_part numeric;
  v_sum numeric := 0;
  v_base date;
begin
  select * into v_receipt from public.purchase_receipts where id = p_receipt_id;
  if not found or v_receipt.status <> 'confirmed' then
    return null;
  end if;
  select * into v_payable from public.accounts_payable
   where company_id = v_receipt.company_id and origin_type = 'purchase_receipt' and origin_id = v_receipt.id;
  if found then
    return v_payable;
  end if;
  -- Valor recebido líquido do desconto do item, proporcional ao aceito.
  select coalesce(sum(ri.accepted_quantity * (poi.unit_price - coalesce(poi.discount, 0) / nullif(poi.ordered_quantity, 0))), 0) into v_amount
    from public.purchase_receipt_items ri
    join public.purchase_order_items poi on poi.id = ri.purchase_order_item_id
   where ri.receipt_id = v_receipt.id and ri.accepted_quantity > 0;
  if v_amount <= 0 then
    return null;
  end if;
  select * into v_order from public.purchase_orders where id = v_receipt.purchase_order_id;
  -- Frete e desconto do pedido entram no título do 1º recebimento.
  if (coalesce(v_order.freight_cost, 0) <> 0 or coalesce(v_order.discount, 0) <> 0) and not exists (
    select 1 from public.accounts_payable ap join public.purchase_receipts r on r.id = ap.origin_id
     where ap.company_id = v_receipt.company_id and ap.origin_type = 'purchase_receipt'
       and r.purchase_order_id = v_order.id and r.id <> v_receipt.id) then
    v_amount := greatest(v_amount + coalesce(v_order.freight_cost, 0) - coalesce(v_order.discount, 0), 0);
  end if;
  if v_amount <= 0 then
    return null;
  end if;
  v_days := coalesce(public.fn_purchase_terms_days(v_order.payment_terms), array[30]);
  v_n := array_length(v_days, 1);
  v_base := coalesce(v_receipt.received_at::date, current_date);

  insert into public.accounts_payable (company_id, supplier_id, description, origin_type, origin_id, document_reference,
    original_amount, issue_date, due_date, notes)
  values (v_receipt.company_id, v_receipt.supplier_id, 'Compra ' || coalesce(v_order.code, '') || ' — recebimento ' || v_receipt.code,
    'purchase_receipt', v_receipt.id, v_receipt.document_number, round(v_amount, 2), v_base, v_base + v_days[1],
    case when v_order.payment_terms is not null then 'Condição: ' || v_order.payment_terms end)
  returning * into v_payable;

  for i in 1..v_n loop
    v_part := case when i = v_n then round(v_amount, 2) - v_sum else round(v_amount / v_n, 2) end;
    v_sum := v_sum + v_part;
    insert into public.accounts_payable_installments (company_id, payable_id, installment_number, due_date, amount)
    values (v_receipt.company_id, v_payable.id, i, v_base + v_days[i], v_part);
  end loop;

  insert into public.audit_logs (company_id, user_id, actor_label, entity, entity_id, action, old_data, new_data)
  values (v_receipt.company_id, public.current_app_user_id(), 'system', 'accounts_payable', v_payable.id, 'CREATE',
    null, jsonb_build_object('origin_type', 'purchase_receipt', 'origin_id', v_receipt.id, 'original_amount', round(v_amount, 2), 'installments', v_n));
  return v_payable;
end;
$$;

alter table public.sales_orders drop constraint if exists sales_orders_total_non_negative;
alter table public.sales_orders add constraint sales_orders_total_non_negative check (total_amount >= 0) not valid;
alter table public.sales_quotes drop constraint if exists sales_quotes_total_non_negative;
alter table public.sales_quotes add constraint sales_quotes_total_non_negative check (total_amount >= 0) not valid;

-- Recebimentos confirmados sem conta a pagar (anteriores à automação da 0108).
do $$
declare
  r record;
begin
  for r in
    select pr.id from public.purchase_receipts pr
    where pr.status = 'confirmed'
      and not exists (select 1 from public.accounts_payable ap where ap.origin_type = 'purchase_receipt' and ap.origin_id = pr.id)
      -- Conta lançada à mão para a mesma nota do fornecedor: não duplica.
      and not exists (
        select 1 from public.accounts_payable ap
        where ap.company_id = pr.company_id and ap.supplier_id = pr.supplier_id
          and coalesce(ap.origin_type, '') <> 'purchase_receipt'
          and nullif(pr.document_number, '') is not null
          and ap.document_reference ilike '%' || pr.document_number || '%')
    order by pr.received_at
  loop
    perform public.fn_payable_from_receipt_internal(r.id);
  end loop;
end;
$$;

-- 0144 — Estrutura de produto (BOM): editar componentes e excluir.
-- A estrutura nascia ativa (quem cria pode aprovar) e não havia como corrigir
-- nem apagar: o jeito era criar outra versão. Agora:
-- 1) fn_replace_bom_items troca a quantidade de referência, as observações e
--    todos os componentes de uma vez — em rascunho ou numa estrutura vigente
--    que ainda não foi usada em ordem de produção.
-- 2) fn_delete_bom exclui a estrutura que nenhuma ordem de produção usou
--    (usada: torne obsoleta e crie uma nova versão).
-- 3) Permissão production_boms.delete para Administrador e Gerente; nos
--    grupos da turma, aluno só exclui estrutura que não está vigente
--    (trava fn_guard_group_delete_active da 0112).
-- Pode rodar de novo.

create or replace function public.fn_replace_bom_items(
  p_bom_id uuid,
  p_reference_quantity numeric,
  p_notes text,
  p_items jsonb
)
returns public.product_boms
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bom public.product_boms;
  v_item jsonb;
  v_seq integer := 10;
  v_used integer;
begin
  select * into v_bom from public.product_boms where id = p_bom_id for update;
  if not found then
    raise exception 'Estrutura não encontrada.' using errcode = 'P0002';
  end if;
  if not public.has_permission(v_bom.company_id, 'production_boms.update') then
    raise exception 'Permissão negada (production_boms.update).' using errcode = '42501';
  end if;
  if v_bom.status not in ('draft', 'active') then
    raise exception 'Estrutura obsoleta não pode ser alterada. Crie uma nova estrutura.' using errcode = 'P0001';
  end if;
  select count(*) into v_used from public.production_orders where bom_id = v_bom.id;
  if v_bom.status = 'active' and v_used > 0 then
    raise exception 'Esta estrutura já foi usada em % ordem(ns) de produção e não pode ser alterada. Torne-a obsoleta e crie uma nova.', v_used using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Informe ao menos um componente.' using errcode = 'P0001';
  end if;

  delete from public.product_bom_items where bom_id = v_bom.id;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if (v_item->>'component_product_id')::uuid = v_bom.product_id then
      raise exception 'Um produto não pode ser componente de sua própria estrutura.' using errcode = 'P0001';
    end if;
    if coalesce((v_item->>'quantity')::numeric, 0) <= 0 then
      raise exception 'A quantidade de cada componente precisa ser maior que zero.' using errcode = 'P0001';
    end if;
    insert into public.product_bom_items (company_id, bom_id, component_product_id, quantity, unit_id, scrap_percentage, sequence, is_optional, notes)
    values (v_bom.company_id, v_bom.id, (v_item->>'component_product_id')::uuid, (v_item->>'quantity')::numeric,
      nullif(v_item->>'unit_id', '')::uuid, coalesce((v_item->>'scrap_percentage')::numeric, 0), v_seq, false, null);
    v_seq := v_seq + 10;
  end loop;

  update public.product_boms
     set reference_quantity = coalesce(nullif(p_reference_quantity, 0), reference_quantity),
         notes = p_notes
   where id = v_bom.id
  returning * into v_bom;

  insert into public.audit_logs (company_id, user_id, entity, entity_id, action, old_data, new_data)
  values (v_bom.company_id, public.current_app_user_id(), 'product_boms', v_bom.id, 'UPDATE', null,
    jsonb_build_object('items', jsonb_array_length(p_items), 'reference_quantity', v_bom.reference_quantity));
  return v_bom;
end;
$$;
revoke all on function public.fn_replace_bom_items(uuid, numeric, text, jsonb) from public, anon;
grant execute on function public.fn_replace_bom_items(uuid, numeric, text, jsonb) to authenticated;

create or replace function public.fn_delete_bom(p_bom_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bom public.product_boms;
  v_used integer;
begin
  select * into v_bom from public.product_boms where id = p_bom_id;
  if not found then
    raise exception 'Estrutura não encontrada.' using errcode = 'P0002';
  end if;
  if not public.has_permission(v_bom.company_id, 'production_boms.delete') then
    raise exception 'Permissão negada (production_boms.delete).' using errcode = '42501';
  end if;
  select count(*) into v_used from public.production_orders where bom_id = v_bom.id;
  if v_used > 0 then
    raise exception 'Esta estrutura foi usada em % ordem(ns) de produção e não pode ser excluída. Torne-a obsoleta.', v_used using errcode = 'P0001';
  end if;
  delete from public.product_boms where id = v_bom.id;
  insert into public.audit_logs (company_id, user_id, entity, entity_id, action, old_data, new_data)
  values (v_bom.company_id, public.current_app_user_id(), 'product_boms', v_bom.id, 'DELETE',
    jsonb_build_object('code', v_bom.code, 'status', v_bom.status), null);
end;
$$;
revoke all on function public.fn_delete_bom(uuid) from public, anon;
grant execute on function public.fn_delete_bom(uuid) to authenticated;

insert into public.permissions (code, module, action, description)
values ('production_boms.delete', 'production_boms', 'delete', 'Excluir estruturas de produto (BOM)')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.code = 'production_boms.delete'
where r.code in ('admin', 'gerente')
on conflict do nothing;

drop trigger if exists guard_group_delete_active on public.product_boms;
create trigger guard_group_delete_active before delete on public.product_boms
  for each row execute function public.fn_guard_group_delete_active();

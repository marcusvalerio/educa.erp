-- 0145 — Local por componente na ordem de produção.
--
-- Até aqui a OP tinha um único "local dos materiais": todos os componentes
-- precisavam estar no mesmo endereço. Na prática cada peça fica no seu
-- endereço (rotor num, tampa noutro). Agora cada material da OP pode ter o
-- próprio local (production_order_materials.location_id); sem local próprio,
-- vale o local padrão da ordem (consumption_location_id), como antes.
--
-- * fn_create_production_order: se o local padrão não tem saldo suficiente de
--   um componente, já sugere o endereço com mais saldo dele.
-- * fn_set_production_material_location: troca o local de um material antes
--   da reserva.
-- * fn_release_production_order: reserva cada material no seu local (uma
--   reserva por local).
-- * consumir / devolver / refugo / baixa na conclusão: movimentam o local do
--   material.

alter table public.production_order_materials
  add column if not exists location_id uuid;

do $$ begin
  alter table public.production_order_materials
    add constraint production_order_materials_location_fk
    foreign key (location_id, company_id) references public.warehouse_locations (id, company_id) on delete restrict;
exception when duplicate_object then null; end $$;

comment on column public.production_order_materials.location_id is
  'Endereço de onde sai este componente. Nulo = local padrão da ordem (production_orders.consumption_location_id).';

-- --------------------------------------------------------------------------
-- Consumir, devolver, refugo e baixa na conclusão: mesma lógica de antes,
-- trocando o local da ordem pelo local do material (com o da ordem de reserva).
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid)
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('fn_consume_production_material', 'fn_return_production_material',
                        'fn_register_production_scrap', 'fn_backflush_production_materials_internal')
  loop
    execute replace(v_def, 'v_order.consumption_location_id',
                    'coalesce(v_material.location_id, v_order.consumption_location_id)');
  end loop;
end $$;

-- --------------------------------------------------------------------------
create or replace function public.fn_create_production_order(p_company_id uuid, p_product_id uuid, p_planned_quantity numeric, p_unit_id uuid, p_source_warehouse_id uuid, p_consumption_location_id uuid, p_target_warehouse_id uuid, p_output_location_id uuid, p_bom_id uuid DEFAULT NULL::uuid, p_priority text DEFAULT 'medium'::text, p_planned_date date DEFAULT NULL::date, p_responsible_user_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text)
 returns production_orders
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_product public.products;
  v_bom public.product_boms;
  v_order public.production_orders;
  v_item record;
  v_component public.products;
  v_base_quantity numeric;
  v_quantity_with_scrap numeric;
  v_final_quantity numeric;
  v_final_unit_id uuid;
  v_factor numeric;
  v_item_count integer := 0;
  v_default_available numeric;
  v_best_location uuid;
begin
  if not public.has_permission(p_company_id, 'production_orders.create') then
    raise exception 'Permissão negada (production_orders.create).' using errcode = '42501';
  end if;

  select * into v_product from public.products where id = p_product_id and company_id = p_company_id;
  if not found then
    raise exception 'Produto não encontrado.' using errcode = 'P0002';
  end if;

  if v_product.production_type not in ('manufactured', 'both') then
    raise exception 'Produto % não está marcado como fabricado (production_type = %). Atualize o cadastro do produto antes de criar uma ordem de produção.', v_product.name, v_product.production_type using errcode = 'P0001';
  end if;

  if p_bom_id is not null then
    select * into v_bom from public.product_boms where id = p_bom_id and company_id = p_company_id and product_id = p_product_id;
    if not found then
      raise exception 'BOM informada não encontrada para este produto.' using errcode = 'P0002';
    end if;
    if v_bom.status = 'draft' then
      raise exception 'Não é possível criar uma ordem a partir de uma BOM em rascunho.' using errcode = 'P0001';
    end if;
  else
    select * into v_bom from public.product_boms where company_id = p_company_id and product_id = p_product_id and status = 'active';
    if not found then
      raise exception 'O produto "%" ainda não tem estrutura (BOM) vigente. Cadastre a estrutura em Produção › Estruturas e ative-a antes de criar a ordem.', v_product.name using errcode = 'P0001';
    end if;
  end if;

  insert into public.production_orders (
    company_id, product_id, bom_id, planned_quantity, unit_id,
    source_warehouse_id, consumption_location_id, target_warehouse_id, output_location_id,
    priority, planned_date, responsible_user_id, notes, created_by
  ) values (
    p_company_id, p_product_id, v_bom.id, p_planned_quantity, p_unit_id,
    p_source_warehouse_id, p_consumption_location_id, p_target_warehouse_id, p_output_location_id,
    coalesce(p_priority, 'medium'), p_planned_date, p_responsible_user_id, p_notes, public.current_app_user_id()
  )
  returning * into v_order;

  for v_item in select * from public.product_bom_items where bom_id = v_bom.id order by sequence
  loop
    select * into v_component from public.products where id = v_item.component_product_id;

    v_base_quantity := v_item.quantity * (p_planned_quantity / v_bom.reference_quantity);
    v_quantity_with_scrap := v_base_quantity * (1 + v_item.scrap_percentage / 100);

    if v_item.unit_id = v_component.unit_id then
      v_final_quantity := v_quantity_with_scrap;
      v_final_unit_id := v_item.unit_id;
    else
      v_factor := null;
      select factor into v_factor from public.unit_conversions
      where company_id = p_company_id and from_unit_id = v_item.unit_id and to_unit_id = v_component.unit_id and status = 'active';

      if v_factor is not null then
        v_final_quantity := v_quantity_with_scrap * v_factor;
        v_final_unit_id := v_component.unit_id;
      else
        select factor into v_factor from public.unit_conversions
        where company_id = p_company_id and from_unit_id = v_component.unit_id and to_unit_id = v_item.unit_id and status = 'active';

        if v_factor is not null then
          v_final_quantity := v_quantity_with_scrap / v_factor;
          v_final_unit_id := v_component.unit_id;
        else
          raise exception 'Componente % (BOM %): unidade do item não coincide com a unidade de estoque do produto e não há unit_conversions cadastrada entre elas.', v_component.name, v_bom.code using errcode = 'P0001';
        end if;
      end if;
    end if;

    -- Local do componente: o padrão da ordem se ele tem saldo suficiente;
    -- senão, o endereço com mais saldo disponível dessa peça.
    v_best_location := null;
    select coalesce(sum(available), 0) into v_default_available
    from public.stock_balances
    where company_id = p_company_id and product_id = v_item.component_product_id
      and location_id = p_consumption_location_id and lot_id is null;
    if v_default_available < round(v_final_quantity, 4) then
      select location_id into v_best_location
      from public.stock_balances
      where company_id = p_company_id and product_id = v_item.component_product_id
        and lot_id is null and available > v_default_available
      order by (available >= round(v_final_quantity, 4)) desc, available desc
      limit 1;
    end if;

    insert into public.production_order_materials (
      company_id, production_order_id, bom_item_id, component_product_id, planned_quantity, unit_id, scrap_percentage, location_id
    ) values (
      p_company_id, v_order.id, v_item.id, v_item.component_product_id, round(v_final_quantity, 4), v_final_unit_id, v_item.scrap_percentage, v_best_location
    );
    v_item_count := v_item_count + 1;
  end loop;

  if v_item_count = 0 then
    raise exception 'A BOM informada não possui componentes — nada para planejar.' using errcode = 'P0001';
  end if;

  insert into public.audit_logs (company_id, user_id, actor_label, entity, entity_id, action, old_data, new_data)
  values (p_company_id, public.current_app_user_id(), 'system', 'production_orders', v_order.id, 'CREATE',
    null, jsonb_build_object('bom_id', v_bom.id, 'bom_version', v_bom.version, 'planned_quantity', p_planned_quantity));

  return v_order;
end;
$function$;

-- --------------------------------------------------------------------------
create or replace function public.fn_set_production_material_location(p_material_id uuid, p_location_id uuid)
 returns production_order_materials
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_material public.production_order_materials;
  v_order public.production_orders;
begin
  select * into v_material from public.production_order_materials where id = p_material_id for update;
  if not found then
    raise exception 'Material da ordem de produção não encontrado.' using errcode = 'P0002';
  end if;
  select * into v_order from public.production_orders where id = v_material.production_order_id for update;

  if not public.has_permission(v_order.company_id, 'production_orders.release') then
    raise exception 'Permissão negada (production_orders.release).' using errcode = '42501';
  end if;
  if v_order.status not in ('draft', 'planned', 'released') then
    raise exception 'O local dos materiais só pode ser trocado antes de a produção começar (status atual: %).', v_order.status using errcode = 'P0001';
  end if;
  if v_material.reserved_quantity > 0 then
    raise exception 'Este material já está reservado no local atual. Cancele a ordem e crie outra para trocar o local.' using errcode = 'P0001';
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.warehouse_locations where id = p_location_id and company_id = v_order.company_id
  ) then
    raise exception 'Local de estoque não encontrado.' using errcode = 'P0002';
  end if;

  update public.production_order_materials
  set location_id = case when p_location_id = v_order.consumption_location_id then null else p_location_id end
  where id = p_material_id
  returning * into v_material;

  insert into public.audit_logs (company_id, user_id, actor_label, entity, entity_id, action, old_data, new_data)
  values (v_order.company_id, public.current_app_user_id(), 'system', 'production_order_materials', v_material.id, 'UPDATE',
    null, jsonb_build_object('location_id', coalesce(v_material.location_id, v_order.consumption_location_id), 'production_order_id', v_order.id));

  return v_material;
end;
$function$;

revoke all on function public.fn_set_production_material_location(uuid, uuid) from public, anon;
grant execute on function public.fn_set_production_material_location(uuid, uuid) to authenticated;

-- --------------------------------------------------------------------------
create or replace function public.fn_release_production_order(p_production_order_id uuid)
 returns production_orders
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_order public.production_orders;
  v_material record;
  v_location uuid;
  v_available numeric;
  v_remaining numeric;
  v_to_reserve numeric;
  v_items jsonb := '[]'::jsonb;
  v_any_reserved boolean := false;
  v_fully_covered boolean;
begin
  select * into v_order from public.production_orders where id = p_production_order_id for update;
  if not found then
    raise exception 'Ordem de produção não encontrada.' using errcode = 'P0002';
  end if;

  if not public.has_permission(v_order.company_id, 'production_orders.release') then
    raise exception 'Permissão negada (production_orders.release).' using errcode = '42501';
  end if;

  if v_order.status not in ('draft', 'planned', 'released') then
    raise exception 'Só é possível liberar/reservar materiais de uma ordem draft, planned ou released (status atual: %).', v_order.status using errcode = 'P0001';
  end if;

  for v_material in
    select * from public.production_order_materials where production_order_id = p_production_order_id for update
  loop
    v_remaining := v_material.planned_quantity - v_material.reserved_quantity;
    if v_remaining > 0 then
      v_location := coalesce(v_material.location_id, v_order.consumption_location_id);
      select coalesce(sum(available), 0) into v_available
      from public.stock_balances
      where company_id = v_order.company_id
        and product_id = v_material.component_product_id
        and location_id = v_location
        and lot_id is not distinct from v_material.lot_id;

      v_to_reserve := least(v_remaining, greatest(v_available, 0));
      if v_to_reserve > 0 then
        v_items := v_items || jsonb_build_array(jsonb_build_object(
          'product_id', v_material.component_product_id,
          'lot_id', v_material.lot_id,
          'quantity', v_to_reserve,
          '_material_id', v_material.id,
          '_location_id', v_location
        ));
        v_any_reserved := true;
      end if;
    end if;
  end loop;

  if v_any_reserved then
    -- Uma reserva por local.
    for v_location in select distinct (elem->>'_location_id')::uuid from jsonb_array_elements(v_items) elem
    loop
      perform public.fn_create_reservation(
        p_company_id => v_order.company_id,
        p_location_id => v_location,
        p_items => (select jsonb_agg(elem) from jsonb_array_elements(v_items) elem where (elem->>'_location_id')::uuid = v_location),
        p_notes => 'Ordem de produção ' || v_order.code,
        p_reference_type => 'production_order',
        p_reference_id => v_order.id
      );
    end loop;

    update public.production_order_materials pom
    set reserved_quantity = pom.reserved_quantity + (elem->>'quantity')::numeric,
        status = case
          when pom.reserved_quantity + (elem->>'quantity')::numeric >= pom.planned_quantity then 'reserved'
          else 'partial'
        end
    from jsonb_array_elements(v_items) elem
    where pom.id = (elem->>'_material_id')::uuid;
  end if;

  select not exists (
    select 1 from public.production_order_materials
    where production_order_id = p_production_order_id and reserved_quantity < planned_quantity
  ) into v_fully_covered;

  update public.production_orders
  set status = case when v_fully_covered then 'materials_reserved' else 'released' end
  where id = p_production_order_id
  returning * into v_order;

  insert into public.audit_logs (company_id, user_id, actor_label, entity, entity_id, action, old_data, new_data)
  values (v_order.company_id, public.current_app_user_id(), 'system', 'production_orders', v_order.id, 'RELEASE',
    null, jsonb_build_object('status', v_order.status, 'fully_covered', v_fully_covered));

  return v_order;
end;
$function$;

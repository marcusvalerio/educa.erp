-- 0143 — NCM opcional na NF de entrada.
-- Nem todo produto tem NCM no cadastro. Na nota de ENTRADA (compra), item sem
-- NCM entra com 00000000 ("NCM não informado") em vez de bloquear a nota.
-- Na nota de SAÍDA o NCM continua obrigatório.
-- Pode rodar de novo.

create or replace function public.fn_add_fiscal_document_item(p_fiscal_document_id uuid, p_product_id uuid, p_quantity numeric, p_unit_price numeric, p_ncm_code text DEFAULT NULL::text, p_ncm_description text DEFAULT NULL::text, p_cfop_code text DEFAULT NULL::text, p_origin_code text DEFAULT NULL::text, p_unit text DEFAULT NULL::text, p_discount numeric DEFAULT 0, p_freight_amount numeric DEFAULT 0, p_insurance_amount numeric DEFAULT 0, p_other_expenses numeric DEFAULT 0, p_source_reference_type text DEFAULT NULL::text, p_source_reference_id uuid DEFAULT NULL::uuid, p_notes text DEFAULT NULL::text)
 RETURNS fiscal_document_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_document public.fiscal_documents;
  v_product public.products;
  v_profile public.product_fiscal_profiles;
  v_ncm public.fiscal_ncms;
  v_nature public.fiscal_operation_natures;
  v_cfop public.fiscal_cfops;
  v_ncm_id uuid;
  v_ncm_code text;
  v_ncm_description text;
  v_cfop_id uuid;
  v_cfop_code text;
  v_origin_code text;
  v_item public.fiscal_document_items;
begin
  select * into v_document from public.fiscal_documents where id = p_fiscal_document_id;
  if not found then
    raise exception 'Documento fiscal não encontrado.' using errcode = 'P0002';
  end if;

  if not public.has_permission(v_document.company_id, 'fiscal_documents.create') then
    raise exception 'Permissão negada (fiscal_documents.create).' using errcode = '42501';
  end if;

  if v_document.status <> 'DRAFT' then
    raise exception 'Só é possível adicionar itens a um documento em rascunho (status atual: %).', v_document.status using errcode = 'P0001';
  end if;

  select * into v_product from public.products where id = p_product_id and company_id = v_document.company_id;
  if not found then
    raise exception 'Produto não encontrado.' using errcode = 'P0002';
  end if;

  v_ncm_code := p_ncm_code;
  v_ncm_description := p_ncm_description;
  v_cfop_code := p_cfop_code;
  v_origin_code := p_origin_code;

  if v_ncm_code is null or v_cfop_code is null or v_origin_code is null then
    select * into v_profile from public.product_fiscal_profiles
    where company_id = v_document.company_id and product_id = p_product_id and status = 'active';

    if found then
      if v_ncm_code is null and v_profile.ncm_id is not null then
        select * into v_ncm from public.fiscal_ncms where id = v_profile.ncm_id;
        if found then
          v_ncm_id := v_ncm.id;
          v_ncm_code := v_ncm.code;
          v_ncm_description := coalesce(v_ncm_description, v_ncm.description);
        end if;
      end if;
      if v_origin_code is null then
        v_origin_code := v_profile.origin_code;
      end if;
    end if;
  end if;

  -- Sem perfil fiscal: usa o NCM do cadastro do produto (8 dígitos).
  if v_ncm_code is null and length(regexp_replace(coalesce(v_product.ncm, ''), '\D', '', 'g')) = 8 then
    v_ncm_code := regexp_replace(v_product.ncm, '\D', '', 'g');
    select * into v_ncm from public.fiscal_ncms where company_id = v_document.company_id and code = v_ncm_code and status = 'active' limit 1;
    if found then
      v_ncm_id := v_ncm.id;
      v_ncm_description := coalesce(v_ncm_description, v_ncm.description);
    end if;
  end if;

  if v_cfop_code is null then
    select * into v_nature from public.fiscal_operation_natures where id = v_document.operation_nature_id;
    if found and v_nature.default_cfop_id is not null then
      select * into v_cfop from public.fiscal_cfops where id = v_nature.default_cfop_id;
      if found then
        v_cfop_id := v_cfop.id;
        v_cfop_code := v_cfop.code;
      end if;
    end if;
  end if;

  if v_ncm_code is null and v_document.direction = 'ENTRADA' then
    v_ncm_code := '00000000';
    v_ncm_description := coalesce(v_ncm_description, 'NCM não informado');
  end if;
  if v_ncm_code is null then
    raise exception 'Produto % sem NCM: informe o NCM no cadastro do produto (8 dígitos) ou no perfil fiscal.', v_product.name using errcode = 'P0001';
  end if;
  if v_cfop_code is null then
    raise exception 'CFOP não informado e a natureza da operação do documento não possui CFOP padrão configurado.' using errcode = 'P0001';
  end if;

  insert into public.fiscal_document_items (
    company_id, fiscal_document_id, product_id, description, ncm_id, ncm_code, ncm_description,
    cfop_id, cfop_code, origin_code, quantity, unit, unit_price, discount, freight_amount, insurance_amount, other_expenses,
    source_reference_type, source_reference_id, notes
  ) values (
    v_document.company_id, p_fiscal_document_id, p_product_id, v_product.name, v_ncm_id, v_ncm_code, v_ncm_description,
    v_cfop_id, v_cfop_code, coalesce(v_origin_code, '0'), p_quantity, coalesce(p_unit, v_product.unit), p_unit_price,
    coalesce(p_discount, 0), coalesce(p_freight_amount, 0), coalesce(p_insurance_amount, 0), coalesce(p_other_expenses, 0),
    p_source_reference_type, p_source_reference_id, p_notes
  )
  returning * into v_item;

  return v_item;
end;
$function$;
revoke execute on function public.fn_add_fiscal_document_item(uuid, uuid, numeric, numeric, text, text, text, text, text, numeric, numeric, numeric, numeric, text, uuid, text) from public, anon;
grant execute on function public.fn_add_fiscal_document_item(uuid, uuid, numeric, numeric, text, text, text, text, text, numeric, numeric, numeric, numeric, text, uuid, text) to authenticated, service_role;

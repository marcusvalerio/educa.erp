-- 0140 — O depósito padrão de cada empresa passa a se chamar "Estoque
-- Principal" (antes "Depósito Principal"), que é como a operação o chama.
-- 1) Empresas novas: fn_seed_company_default_warehouse cria com o nome novo.
-- 2) Empresas existentes: renomeia só quem ainda tem o nome padrão antigo
--    (um nome que a empresa já trocou é mantido). O código PRINCIPAL não muda.
-- Pode rodar de novo.

create or replace function public.fn_seed_company_default_warehouse(p_company_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.warehouses (company_id, code, name, type)
  values (p_company_id, 'PRINCIPAL', 'Estoque Principal', 'standard')
  on conflict (company_id, code) do update set company_id = excluded.company_id
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.warehouses where company_id = p_company_id and code = 'PRINCIPAL';
  end if;

  return v_id;
end;
$$;

update public.warehouses
set name = 'Estoque Principal'
where code = 'PRINCIPAL' and name = 'Depósito Principal';

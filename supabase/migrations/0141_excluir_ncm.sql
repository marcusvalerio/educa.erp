-- 0141 — Excluir NCM (Fiscal › Classificação NCM).
-- 1) Permissão fiscal_ncms.delete, concedida ao Administrador e ao Gerente
--    de cada empresa (nos grupos, o modelo de Gerente já inclui exclusões —
--    fn_role_template_permission_codes; os demais papéis não excluem).
-- 2) Nos grupos da turma, aluno só exclui NCM já inativo (mesma trava dos
--    cadastros, fn_guard_group_delete_active da 0112).
-- NCM em uso (regra fiscal, perfil fiscal de produto, item de nota) é
-- recusado pela API (deleteFiscalNcm); regra fiscal ainda tem a FK restrict.
-- Pode rodar de novo.

insert into public.permissions (code, module, action, description)
values ('fiscal_ncms.delete', 'fiscal_ncms', 'delete', 'Excluir códigos NCM')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.code = 'fiscal_ncms.delete'
where r.code in ('admin', 'gerente')
on conflict do nothing;

drop trigger if exists guard_group_delete_active on public.fiscal_ncms;
create trigger guard_group_delete_active before delete on public.fiscal_ncms
  for each row execute function public.fn_guard_group_delete_active();

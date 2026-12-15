-- Ajuste de saldo de conta financeira (caixa/banco).
-- O saldo continua mudando só por movimentação: o ajuste lança um crédito ou
-- débito com a diferença (reference_type BALANCE_ADJUSTMENT), que fica no extrato.

create or replace function public.fn_adjust_financial_account_balance(
  p_account_id uuid,
  p_new_balance numeric,
  p_reason text default null
)
returns public.financial_accounts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account public.financial_accounts;
  v_delta numeric;
begin
  if p_new_balance is null then
    raise exception 'Informe o novo saldo.' using errcode = '22023';
  end if;
  select * into v_account from public.financial_accounts where id = p_account_id;
  if not found then
    raise exception 'Conta financeira não encontrada.' using errcode = 'P0002';
  end if;
  if not public.has_permission(v_account.company_id, 'financial_accounts.update') then
    raise exception 'Permissão negada (financial_accounts.update).' using errcode = '42501';
  end if;

  v_delta := round(p_new_balance, 2) - v_account.current_balance;
  if v_delta <> 0 then
    perform public.fn_post_financial_transaction(
      v_account.company_id, v_account.id,
      case when v_delta > 0 then 'CREDIT' else 'DEBIT' end,
      abs(v_delta), null, null, 'BALANCE_ADJUSTMENT', null,
      coalesce(nullif(trim(p_reason), ''), 'Ajuste de saldo'),
      null, public.current_app_user_id()
    );
  end if;

  select * into v_account from public.financial_accounts where id = p_account_id;
  return v_account;
end;
$$;

revoke all on function public.fn_adjust_financial_account_balance(uuid, numeric, text) from public;
grant execute on function public.fn_adjust_financial_account_balance(uuid, numeric, text) to authenticated;

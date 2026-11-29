-- Run in the Supabase SQL Editor to enable employee expense auto-approval.
alter table public.companies
  add column if not exists employee_auto_approval_limit numeric not null default 30000
  check (employee_auto_approval_limit >= 0);

create or replace function public.guard_employee_auto_approval_limit()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.employee_auto_approval_limit is distinct from old.employee_auto_approval_limit
    and not exists (
      select 1
      from public.users u
      where u.company_id = new.id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'owner'
    )
  then
    raise exception 'Only the company owner can change the employee auto-approval limit'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists companies_guard_employee_auto_approval_limit on public.companies;
create trigger companies_guard_employee_auto_approval_limit
  before update of employee_auto_approval_limit on public.companies
  for each row execute function public.guard_employee_auto_approval_limit();

create or replace function public.set_employee_expense_auto_approval_limit(
  p_company_id uuid,
  p_limit numeric
)
returns numeric
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_limit is null or p_limit < 0 then
    raise exception 'The auto-approval limit must be zero or greater'
      using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.users u
    where u.company_id = p_company_id
      and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and u.role = 'owner'
  ) then
    raise exception 'Only the company owner can change the employee auto-approval limit'
      using errcode = '42501';
  end if;

  update public.companies
  set employee_auto_approval_limit = p_limit
  where id = p_company_id;

  if not found then
    raise exception 'Company not found'
      using errcode = 'P0002';
  end if;

  return p_limit;
end;
$$;

revoke all on function public.set_employee_expense_auto_approval_limit(uuid, numeric) from public;
grant execute on function public.set_employee_expense_auto_approval_limit(uuid, numeric) to authenticated;

create or replace function public.apply_employee_expense_auto_approval()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member_role text;
  approval_limit numeric;
begin
  select u.role
  into member_role
  from public.users u
  where u.company_id = new.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if member_role = 'employee' then
    select c.employee_auto_approval_limit
    into approval_limit
    from public.companies c
    where c.id = new.company_id;

    approval_limit := coalesce(approval_limit, 30000);
    if new.amount is not null and new.amount >= 0 and new.amount <= approval_limit then
      new.status := 'approved';
      new.approval_required := false;
    else
      new.status := 'pending';
      new.approval_required := true;
    end if;
  elsif member_role in ('owner', 'partner') and tg_op = 'INSERT' then
    new.status := 'approved';
    new.approval_required := false;
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_apply_employee_auto_approval on public.expenses;
create trigger expenses_apply_employee_auto_approval
  before insert or update on public.expenses
  for each row execute function public.apply_employee_expense_auto_approval();

notify pgrst, 'reload schema';

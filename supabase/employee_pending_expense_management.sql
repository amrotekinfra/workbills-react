-- Run in the Supabase SQL Editor after employee_expense_approval.sql.
-- Owners can manage all company expenses; partners can manage only their own,
-- while retaining status-only approval/rejection access to team submissions.
-- Employees may edit or delete only their own expenses while approval is pending.

alter table public.expenses enable row level security;

drop policy if exists "Partners can update own expenses and review approvals" on public.expenses;
create policy "Partners can update own expenses and review approvals"
  on public.expenses for update to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'partner'
        and (
          expenses.created_by = auth.uid()
          or expenses.status in ('pending', 'rejected')
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'partner'
    )
  );

drop policy if exists "Partners can delete own expenses" on public.expenses;
create policy "Partners can delete own expenses"
  on public.expenses for delete to authenticated
  using (
    expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'partner'
    )
  );

create or replace function public.guard_partner_expense_updates()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  member_role text;
begin
  select u.role
  into member_role
  from public.users u
  where u.company_id = old.company_id
    and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;

  if member_role = 'partner' then
    if new.company_id is distinct from old.company_id
      or new.created_by is distinct from old.created_by
    then
      raise exception 'Partners cannot change expense ownership'
        using errcode = '42501';
    end if;

    if old.created_by is distinct from auth.uid() then
      if (to_jsonb(new) - 'status' - 'rejection_reason')
        is distinct from (to_jsonb(old) - 'status' - 'rejection_reason')
      then
        raise exception 'Partners can only edit expenses they created'
          using errcode = '42501';
      end if;

      if not (
        (old.status = 'pending' and new.status = 'approved' and new.rejection_reason is null)
        or (old.status = 'pending' and new.status = 'rejected')
        or (old.status = 'rejected' and new.status = 'pending' and new.rejection_reason is null)
      ) then
        raise exception 'Partners can only approve, reject, or reopen team expenses'
          using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_guard_partner_updates on public.expenses;
create trigger expenses_guard_partner_updates
  before update on public.expenses
  for each row execute function public.guard_partner_expense_updates();

drop policy if exists "Employees can update own pending expenses" on public.expenses;
create policy "Employees can update own pending expenses"
  on public.expenses for update to authenticated
  using (
    expenses.status = 'pending'
    and expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'employee'
    )
  )
  with check (
    expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'employee'
    )
    and (
      (
        expenses.amount >= 0
        and expenses.amount <= coalesce((
          select c.employee_auto_approval_limit
          from public.companies c
          where c.id = expenses.company_id
        ), 30000)
        and expenses.status = 'approved'
        and expenses.approval_required = false
      )
      or (
        expenses.amount > coalesce((
          select c.employee_auto_approval_limit
          from public.companies c
          where c.id = expenses.company_id
        ), 30000)
        and expenses.status = 'pending'
        and expenses.approval_required = true
      )
    )
  );

drop policy if exists "Employees can delete own pending expenses" on public.expenses;
create policy "Employees can delete own pending expenses"
  on public.expenses for delete to authenticated
  using (
    expenses.status = 'pending'
    and expenses.created_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.role = 'employee'
    )
  );

drop policy if exists "Expense updates limited to managers or pending owners" on public.expenses;
create policy "Expense updates limited to managers or pending owners"
  on public.expenses as restrictive for update to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          u.role = 'owner'
          or (
            u.role = 'partner'
            and (
              expenses.created_by = auth.uid()
              or expenses.status in ('pending', 'rejected')
            )
          )
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and expenses.status = 'pending'
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          u.role in ('owner', 'partner')
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and (
              (
                expenses.amount >= 0
                and expenses.amount <= coalesce((
                  select c.employee_auto_approval_limit
                  from public.companies c
                  where c.id = expenses.company_id
                ), 30000)
                and expenses.status = 'approved'
                and expenses.approval_required = false
              )
              or (
                expenses.amount > coalesce((
                  select c.employee_auto_approval_limit
                  from public.companies c
                  where c.id = expenses.company_id
                ), 30000)
                and expenses.status = 'pending'
                and expenses.approval_required = true
              )
            )
          )
        )
    )
  );

drop policy if exists "Expense deletions limited to managers or pending owners" on public.expenses;
create policy "Expense deletions limited to managers or pending owners"
  on public.expenses as restrictive for delete to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.company_id = expenses.company_id
        and lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and (
          u.role = 'owner'
          or (
            u.role = 'partner'
            and expenses.created_by = auth.uid()
          )
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and expenses.status = 'pending'
          )
        )
    )
  );

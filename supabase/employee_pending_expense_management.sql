-- Run in the Supabase SQL Editor after employee_expense_approval.sql.
-- Employees may edit or delete only their own expenses while approval is pending.
-- Existing owner/partner policies and project-assignment restrictions remain in force.

alter table public.expenses enable row level security;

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
          u.role in ('owner', 'partner')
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
          u.role in ('owner', 'partner')
          or (
            u.role = 'employee'
            and expenses.created_by = auth.uid()
            and expenses.status = 'pending'
          )
        )
    )
  );

-- Allows signed-in company members to upload entry receipt photos to their own folder.
-- Run this once in Supabase after the users table and receipts bucket exist.

drop policy if exists "Company members can upload expense receipts"
  on storage.objects;
create policy "Company members can upload expense receipts"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'receipts'
    and auth.uid()::text = split_part(name, '/', 2)
    and exists (
      select 1
      from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id::text = split_part(name, '/', 1)
        and u.role in ('owner', 'partner', 'employee')
    )
  );

drop policy if exists "Company members can view expense receipts"
  on storage.objects;
create policy "Company members can view expense receipts"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'receipts'
    and exists (
      select 1
      from public.users u
      where lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and u.company_id::text = split_part(name, '/', 1)
        and u.role in ('owner', 'partner', 'employee')
    )
  );

-- Run once in the Supabase SQL editor to enable private compliance document storage.
create table if not exists public.compliance_documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  uploaded_by uuid references auth.users(id) on delete set null,
  document_type text not null,
  title text not null,
  authority text,
  reference_number text,
  issue_date date,
  due_date date,
  notes text,
  file_path text not null,
  file_name text not null,
  mime_type text not null,
  file_size bigint not null check (file_size > 0),
  created_at timestamptz not null default now()
);

create index if not exists compliance_documents_company_due_idx
  on public.compliance_documents (company_id, due_date);

alter table public.compliance_documents enable row level security;

drop policy if exists "Company owners and partners can view compliance documents"
  on public.compliance_documents;
create policy "Company owners and partners can view compliance documents"
  on public.compliance_documents for select to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id = compliance_documents.company_id
        and u.role in ('owner', 'partner')
    )
  );

drop policy if exists "Company owners and partners can upload compliance documents"
  on public.compliance_documents;
create policy "Company owners and partners can upload compliance documents"
  on public.compliance_documents for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id = compliance_documents.company_id
        and u.role in ('owner', 'partner')
    )
  );

drop policy if exists "Company owners and partners can delete compliance documents"
  on public.compliance_documents;
create policy "Company owners and partners can delete compliance documents"
  on public.compliance_documents for delete to authenticated
  using (
    exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id = compliance_documents.company_id
        and u.role in ('owner', 'partner')
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'compliance-documents',
  'compliance-documents',
  false,
  15728640,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Company owners and partners can view compliance files"
  on storage.objects;
create policy "Company owners and partners can view compliance files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'compliance-documents'
    and exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id::text = (storage.foldername(name))[1]
        and u.role in ('owner', 'partner')
    )
  );

drop policy if exists "Company owners and partners can upload compliance files"
  on storage.objects;
create policy "Company owners and partners can upload compliance files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'compliance-documents'
    and exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id::text = (storage.foldername(name))[1]
        and u.role in ('owner', 'partner')
    )
  );

drop policy if exists "Company owners and partners can delete compliance files"
  on storage.objects;
create policy "Company owners and partners can delete compliance files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'compliance-documents'
    and exists (
      select 1 from public.users u
      where u.id = auth.uid()
        and u.company_id::text = (storage.foldername(name))[1]
        and u.role in ('owner', 'partner')
    )
  );

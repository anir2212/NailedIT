-- NailedIT initial schema. Run once on a fresh Supabase project.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  address jsonb,
  role text not null default 'customer' check (role in ('customer','admin')),
  pdpa_consent_at timestamptz,
  marketing_consent_at timestamptz,
  created_at timestamptz not null default now()
);

-- security definer so policies can call it without RLS recursion
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- backfill any users created before this migration
insert into public.profiles (id)
select id from auth.users on conflict (id) do nothing;

alter table public.profiles enable row level security;
create policy "profiles_select_own" on public.profiles for select using (id = auth.uid() or public.is_admin());
create policy "profiles_update_own" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
-- Users may not change their own role: only these columns are updatable by the API roles.
revoke update on public.profiles from anon, authenticated;
grant update (full_name, phone, address, pdpa_consent_at, marketing_consent_at) on public.profiles to authenticated;

-- ---------------------------------------------------------------- sizing_profiles (history; latest = current)
create table public.sizing_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  left_sizes jsonb not null,
  right_sizes jsonb not null,
  widths_mm jsonb,
  spares jsonb not null default '[]'::jsonb,
  method text not null check (method in ('manual','photo')),
  created_at timestamptz not null default now()
);
create index sizing_profiles_user_idx on public.sizing_profiles (user_id, created_at desc);
alter table public.sizing_profiles enable row level security;
create policy "sizing_select_own" on public.sizing_profiles for select using (user_id = auth.uid());
create policy "sizing_insert_own" on public.sizing_profiles for insert with check (user_id = auth.uid());
create policy "sizing_delete_own" on public.sizing_profiles for delete using (user_id = auth.uid());

-- ---------------------------------------------------------------- designs (public catalog)
create table public.designs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  family text,
  variant_name text,
  image_path text,
  tier text not null default 'atelier',
  base_price_cents int not null default 4800 check (base_price_cents >= 0),
  active boolean not null default true
);
alter table public.designs enable row level security;
create policy "designs_public_read" on public.designs for select using (true);
create policy "designs_admin_write" on public.designs for all using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------- saved_designs
create table public.saved_designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('catalog','upload','request')),
  name text,
  image_path text,
  per_finger_paths jsonb,
  note text,
  catalog_slug text,
  created_at timestamptz not null default now()
);
create index saved_designs_user_idx on public.saved_designs (user_id, created_at desc);
alter table public.saved_designs enable row level security;
create policy "saved_designs_own" on public.saved_designs for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------------------------------------------------------------- orders
-- Rows are created by the create-checkout edge function (service role bypasses RLS).
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  status text not null default 'pending_payment' check (status in (
    'pending_payment','paid','sent_to_studio','in_production','proof_uploaded',
    'proof_approved','changes_requested','shipped','delivered','cancelled')),
  shape text,
  length text,
  finish text,
  sizes jsonb,
  spares jsonb,
  design jsonb,
  note text,
  subtotal_cents int not null default 0,
  total_cents int not null default 0,
  currency text not null default 'sgd',
  stripe_session_id text unique,
  stripe_payment_intent text,
  shipping_address jsonb,
  batch_id uuid,
  tracking_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_user_idx on public.orders (user_id, created_at desc);
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();
alter table public.orders enable row level security;
create policy "orders_select_own_or_admin" on public.orders for select using (user_id = auth.uid() or public.is_admin());
create policy "orders_admin_update" on public.orders for update using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------- order_items
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null check (kind in ('nail_set','addon')),
  sku text,
  name text not null,
  unit_price_cents int not null check (unit_price_cents >= 0),
  quantity int not null default 1 check (quantity > 0),
  -- Per-set spec for nail_set rows: design, shape, length, finish, sizes, spares, note.
  config jsonb
);
create index order_items_order_idx on public.order_items (order_id);
alter table public.order_items enable row level security;
create policy "order_items_select" on public.order_items for select using (
  public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));

-- ---------------------------------------------------------------- order_events
create table public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (status in (
    'pending_payment','paid','sent_to_studio','in_production','proof_uploaded',
    'proof_approved','changes_requested','shipped','delivered','cancelled')),
  note text,
  proof_photo_path text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, created_at);
alter table public.order_events enable row level security;
create policy "order_events_select" on public.order_events for select using (
  public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));
create policy "order_events_admin_insert" on public.order_events for insert with check (public.is_admin());
create policy "order_events_customer_proof_response" on public.order_events for insert with check (
  status in ('proof_approved','changes_requested')
  and created_by = auth.uid()
  and exists (select 1 from public.orders o
              where o.id = order_id and o.user_id = auth.uid() and o.status = 'proof_uploaded'));

-- copy event status onto the order (security definer: customers cannot update orders directly)
create or replace function public.apply_order_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set status = new.status where id = new.order_id;
  return new;
end $$;
create trigger order_events_apply_status after insert on public.order_events
  for each row execute function public.apply_order_event();

-- ---------------------------------------------------------------- studios & batches (admin only)
create table public.studios (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country text not null default 'VN',
  contact jsonb,
  active boolean not null default true
);
create table public.production_batches (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid references public.studios(id) on delete set null,
  cutoff_date date,
  shipped_at timestamptz,
  status text not null default 'open'
);
alter table public.studios enable row level security;
alter table public.production_batches enable row level security;
create policy "studios_admin" on public.studios for all using (public.is_admin()) with check (public.is_admin());
create policy "batches_admin" on public.production_batches for all using (public.is_admin()) with check (public.is_admin());
alter table public.orders add constraint orders_batch_fk foreign key (batch_id)
  references public.production_batches(id) on delete set null;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public) values
  ('uploads', 'uploads', false),
  ('proofs',  'proofs',  false),
  ('catalog', 'catalog', true)
on conflict (id) do nothing;

-- uploads: object path must be  <auth.uid()>/...  inside the bucket
create policy "uploads_own_read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads_own_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads_own_update" on storage.objects for update to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads_own_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads_admin_read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and public.is_admin());

-- proofs: object path must be  <order_id>/...  ; admin writes, order owner reads
create policy "proofs_admin_all" on storage.objects for all to authenticated
  using (bucket_id = 'proofs' and public.is_admin())
  with check (bucket_id = 'proofs' and public.is_admin());
create policy "proofs_owner_read" on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and exists (
    select 1 from public.orders o
    where o.id::text = (storage.foldername(name))[1] and o.user_id = auth.uid()));

-- catalog: public read, admin write
create policy "catalog_public_read" on storage.objects for select using (bucket_id = 'catalog');
create policy "catalog_admin_write" on storage.objects for all to authenticated
  using (bucket_id = 'catalog' and public.is_admin())
  with check (bucket_id = 'catalog' and public.is_admin());

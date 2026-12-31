-- One record per customer: waitlist sign-ups, guests and verified accounts alike.
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text unique check (email = lower(email) and char_length(email) <= 254),
  phone text check (phone ~ '^\+[0-9]{8,15}$'),
  name text check (char_length(name) <= 80),
  email_verified_at timestamptz,
  subscribed_at timestamptz,
  unsubscribed_at timestamptz,
  unsubscribe_token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);
-- WhatsApp-only sign-ups are told apart by their number.
create unique index customers_phone_only_key on public.customers (phone) where email is null;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique check (ref ~ '^LB-[0-9]{4,}$'),
  customer_id uuid not null references public.customers (id) on delete restrict,
  contact_name text not null check (char_length(contact_name) <= 80),
  batch_id integer not null,
  batch_label text,
  size integer not null check (size > 0),
  qty integer not null check (qty > 0),
  donuts integer not null check (donuts > 0),
  flavours jsonb not null,
  method text not null check (method in ('delivery', 'collection')),
  address jsonb,
  total_cents integer not null check (total_cents >= 0),
  paid_cents integer check (paid_cents >= 0),
  status text not null check (status in ('paid', 'review')),
  fulfilment text check (fulfilment in ('delivered')),
  note text,
  payment_id text unique,
  mode text,
  lookup_token text not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index orders_customer_id_idx on public.orders (customer_id);
create index orders_batch_id_idx on public.orders (batch_id);

-- Access: nothing for visitors. A signed-in customer reads only their own rows. The server uses the secret key.
alter table public.customers enable row level security;
alter table public.orders enable row level security;
revoke all on public.customers, public.orders from anon, authenticated;

grant select (id, email, phone, name, email_verified_at, subscribed_at, unsubscribed_at, created_at) on public.customers to authenticated;
grant update (name, phone, subscribed_at, unsubscribed_at) on public.customers to authenticated;
grant select (id, ref, customer_id, contact_name, batch_label, size, qty, donuts, flavours, method, address, total_cents, paid_cents, status, fulfilment, created_at, paid_at) on public.orders to authenticated;

create policy "Customers read own profile" on public.customers for select to authenticated
  using (auth_user_id = (select auth.uid()));
create policy "Customers update own profile" on public.customers for update to authenticated
  using (auth_user_id = (select auth.uid())) with check (auth_user_id = (select auth.uid()));
create policy "Customers read own orders" on public.orders for select to authenticated
  using (customer_id in (select id from public.customers where auth_user_id = (select auth.uid())));

-- A guest record is handed to an account only once that account has proved it owns the email.
create schema if not exists private;

create function private.link_verified_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null then
    update public.customers
       set auth_user_id = new.id, email_verified_at = new.email_confirmed_at
     where email = lower(new.email) and auth_user_id is null;
  end if;
  return new;
end $$;
create trigger link_customer_on_verify after insert or update of email_confirmed_at on auth.users
  for each row execute function private.link_verified_user();

-- The same link for a record created after the account was already verified.
create function private.link_new_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select u.id, u.email_confirmed_at into new.auth_user_id, new.email_verified_at
    from auth.users u
   where lower(u.email) = new.email and u.email_confirmed_at is not null
     and not exists (select 1 from public.customers c where c.auth_user_id = u.id);
  return new;
end $$;
create trigger link_new_customer before insert on public.customers
  for each row execute function private.link_new_customer();

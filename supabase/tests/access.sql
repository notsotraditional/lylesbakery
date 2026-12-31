-- Access rules for customers and orders. Run as the database owner; everything is rolled back.
begin;

insert into public.customers (email, name) values ('a@example.test', 'A'), ('b@example.test', 'B');
insert into public.orders (ref, customer_id, contact_name, batch_id, size, qty, donuts, flavours, method, total_cents, status, lookup_token)
select 'LB-' || case c.name when 'A' then '9001' else '9002' end, c.id, c.name, 1, 4, 1, 4, '{"Jam":4}', 'collection', 14000, 'paid', 't'
  from public.customers c where c.email in ('a@example.test', 'b@example.test');

-- A signs up but has not verified yet: nothing is linked.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'a@example.test');
do $$ begin
  assert (select auth_user_id is null from public.customers where email = 'a@example.test'), 'unverified account was linked';
end $$;
-- A verifies: the guest record and its orders become theirs.
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
do $$
declare n int;
begin
  assert (select count(*) = 1 and min(email) = 'a@example.test' from public.customers), 'A sees other customers';
  assert (select count(*) = 1 and min(ref) = 'LB-9001' from public.orders), 'A sees other orders';
  update public.customers set subscribed_at = null, unsubscribed_at = now() where email = 'b@example.test';
  get diagnostics n = row_count;
  assert n = 0, 'A changed B';
  update public.customers set unsubscribed_at = now();
  get diagnostics n = row_count;
  assert n = 1, 'A cannot unsubscribe';
  begin update public.customers set email = 'b@example.test'; assert false, 'A changed their email';
  exception when insufficient_privilege then null; end;
  begin perform lookup_token from public.orders; assert false, 'A read a lookup token';
  exception when insufficient_privilege then null; end;
  begin delete from public.orders; assert false, 'A deleted orders';
  exception when insufficient_privilege then null; end;
end $$;

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$ begin
  begin perform 1 from public.customers; assert false, 'anon read customers';
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.orders; assert false, 'anon read orders';
  exception when insufficient_privilege then null; end;
  begin insert into public.customers (email) values ('x@example.test'); assert false, 'anon wrote a customer';
  exception when insufficient_privilege then null; end;
end $$;

select 'all access checks passed' as result;
rollback;

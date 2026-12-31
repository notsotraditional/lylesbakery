-- The orders policy looks the customer up by auth_user_id, so the signed-in role must be able to read it.
-- Row security still limits them to their own row.
grant select (auth_user_id) on public.customers to authenticated;

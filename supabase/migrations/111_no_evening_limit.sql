-- 111: no limit on orders per day. The "Orders per evening" setting is gone from Admin → Settings; a full day no
-- longer pushes new orders to tomorrow ("heavy traffic today"). The column stays with a number no day will reach.
-- Run once in Supabase → SQL Editor. Safe to run again.
update public.private_settings set daily_order_cap = 100000 where id = 1;

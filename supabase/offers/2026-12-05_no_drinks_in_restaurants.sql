-- 2026-12-05: no grocery cold drinks inside restaurant menus any more (Monster Energy, Monster Ultra, Diet Coke).
-- They stay in the grocery shop as before; only the "Cold drinks" section at the end of every menu goes away,
-- in both apps at once (no app update needed). Run in Supabase → SQL Editor.
update public.products set food_addon = false where food_addon;

-- Check: 0 means no restaurant shows a grocery drink.
select count(*) as drinks_in_restaurants from public.products where food_addon;

-- =====================================================================
--  The board has no closing time — it shuts when the score goes in
--
--  Until now a court stopped taking picks at first serve: post_offer,
--  take_offer, counter_offer and accept_counter all raise if
--  now() >= scheduled_courts.closes_at. The reason given in post_offer
--  was never the clock itself but what the clock stood in for:
--
--    "Results land hours after play -- last week's three courts were
--     stamped at 01:48am -- so anyone who played would otherwise be
--     betting on a known result."
--
--  Grills's call is that nobody in this league bets once play has
--  started, and the 7pm cut-off is a nuisance: a price can't go up at
--  7:05 while the first game is being warmed up.
--
--  So the clock goes, and the thing it was standing in for is enforced
--  directly instead: a court is shut once a result exists for it.
--
--  This is written as a TRIGGER rather than by rewriting those four
--  functions, deliberately. The live database is known to diverge from
--  the .sql files in this repo, so a `create or replace` carrying the
--  repo's body could quietly revert a fix that only ever went in live.
--  A trigger is purely additive, and it guards the tables themselves, so
--  a future RPC cannot forget it.
--
--  Run in the Supabase SQL editor. Safe to re-run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Does this court have a result yet?
-- ---------------------------------------------------------------------
-- v_court_results already does the hard part: it matches a court to a
-- match on the four players rather than on court order, and leaves
-- winning_side null for a part-entered or abandoned one. An unfinished
-- match therefore does NOT shut the book, which is right — nothing is
-- known yet.
create or replace function public.court_has_result(p_court_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.v_court_results
     where court_id = p_court_id
       and winning_side is not null
  );
$$;

-- ---------------------------------------------------------------------
-- 2. Nothing new on a court whose answer is known
-- ---------------------------------------------------------------------
-- Covers all three ways a pick enters the book: posting a price
-- (wager_offers), taking one (wager_fills), and answering one
-- (wager_counters). Accepting a counter writes a fill, so that is
-- covered by the wager_fills trigger.
create or replace function public.reject_pick_after_result()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_court uuid;
begin
  if tg_table_name = 'wager_offers' then
    v_court := new.court_id;
  else
    select o.court_id into v_court
      from public.wager_offers o
     where o.id = new.offer_id;
  end if;

  if v_court is not null and public.court_has_result(v_court) then
    raise exception 'That court already has a result — the book on it is shut';
  end if;

  return new;
end;
$$;

drop trigger if exists no_picks_after_result on public.wager_offers;
create trigger no_picks_after_result
  before insert on public.wager_offers
  for each row execute function public.reject_pick_after_result();

drop trigger if exists no_fills_after_result on public.wager_fills;
create trigger no_fills_after_result
  before insert on public.wager_fills
  for each row execute function public.reject_pick_after_result();

drop trigger if exists no_counters_after_result on public.wager_counters;
create trigger no_counters_after_result
  before insert on public.wager_counters
  for each row execute function public.reject_pick_after_result();

-- ---------------------------------------------------------------------
-- 3. Retire the clock
-- ---------------------------------------------------------------------
-- The four RPCs still carry `if now() >= v_court.closes_at`. Rather than
-- rewrite them, the value is put beyond reach: 'infinity' is a real
-- timestamptz and now() is never greater than it, so the guard stops
-- firing and the column stops meaning anything. It stays NOT NULL, so
-- nothing that writes a court needs changing either.
create or replace function public.court_closes_at(p_played_on date, p_time text)
returns timestamptz
language sql
immutable
as $$
  select 'infinity'::timestamptz;
$$;

-- Every court still taking picks. A void or settled court is left alone:
-- its closes_at is part of the record of a night already dealt with.
update public.scheduled_courts
   set closes_at = 'infinity'::timestamptz
 where status = 'open'
   and closes_at <> 'infinity'::timestamptz;

commit;

-- ---------------------------------------------------------------------
--  VERIFY — run after the COMMIT
-- ---------------------------------------------------------------------

-- 1. Expect three rows, all 'no_..._after_result'.
select tgname, tgrelid::regclass as on_table
  from pg_trigger
 where tgname in ('no_picks_after_result','no_fills_after_result',
                  'no_counters_after_result')
 order by tgname;

-- 2. Expect every open court to read 'infinity', and court_has_result to
--    be false for tonight's three (no scores in yet) — or true for any
--    whose result is already recorded.
select court_no, status, closes_at,
       public.court_has_result(id) as has_result
  from public.scheduled_courts
 where played_on = current_date
 order by court_no;

-- 3. Expect 'infinity'.
select public.court_closes_at(current_date, '7:00 PM') as new_courts_close_at;

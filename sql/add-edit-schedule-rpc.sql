-- =====================================================================
--  In-app schedule editing — update venues, sub players, or swap courts
--  atomically without writing one-off SQL scripts every Monday.
--
--  WHY ONE RPC INSTEAD OF BROWSER WRITES
--
--  A scheduled night lives in TWO tables:
--    - scheduled_courts  (normalised rows with member UUIDs, used by wagers)
--    - scheduled_matches (jsonb array of names, used by index.html & results)
--
--  Editing one without the other splits the site into two different stories
--  about the same night. Putting the whole edit inside one SECURITY DEFINER
--  transaction guarantees:
--
--    1. Venue / start-time changes update both tables in place and void
--       ZERO wagers (same rule as move-courts-1-2-to-msx.sql).
--    2. Player or partnership changes on a court ONLY touch that court:
--       - if the court has any wager offers, pending counters are expired,
--         offers are voided, the old court row is marked 'void' (preserving
--         the exact pairing those bets were made on), and a fresh open court
--         row is inserted for the new pairing (same rule as
--         sub-moyers-for-rayhill.sql);
--       - if the court has zero offers, it is updated in place (same rule as
--         swap-drake-dolcetti.sql).
--       Untouched courts and their wagers are never disturbed.
--    3. scheduled_matches.courts jsonb is rebuilt directly from the live
--       scheduled_courts rows, so the two tables cannot drift apart.
--    4. Optionally marks subbed-out players unavailable in `availability`
--       for that night (only updating rows that already exist).
--
--  Purely additive. Run in the Supabase SQL Editor. Safe to re-run.
-- =====================================================================

begin;

create or replace function public.update_scheduled_night(
  p_played_on         date,
  p_courts            jsonb,
  p_mark_unavailable  uuid[] default array[]::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item         jsonb;
  v_court_no     smallint;
  v_t1p1         uuid;
  v_t1p2         uuid;
  v_t2p1         uuid;
  v_t2p2         uuid;
  v_loc          text;
  v_time         text;

  v_old          record;
  v_season       text;
  v_week_label   text;
  v_same_pairs   boolean;
  v_has_offers   boolean;
  v_off_voided   int := 0;
  v_fill_voided  int := 0;
  v_n            int;

  v_seen_courts  smallint[] := array[]::smallint[];
  v_seen_players uuid[]     := array[]::uuid[];
  v_player       uuid;

  v_players_chg  smallint[] := array[]::smallint[];
  v_venue_chg    smallint[] := array[]::smallint[];
  v_new_json     jsonb;
  v_unavail_n    int := 0;
begin
  if not public.auth_is_admin() then
    raise exception 'Only an admin can edit the schedule';
  end if;

  if p_played_on is null then
    raise exception 'Match date is required';
  end if;

  if p_courts is null or jsonb_typeof(p_courts) <> 'array' or jsonb_array_length(p_courts) = 0 then
    raise exception 'At least one court is required';
  end if;

  -- Lock all existing live courts for this night so concurrent edits or bets
  -- serialize cleanly.
  select season, week_label
    into v_season, v_week_label
    from public.scheduled_courts
   where played_on = p_played_on
     and status <> 'void'
   order by court_no
   limit 1
     for update;

  if v_season is null then
    raise exception 'No live scheduled courts found for %', p_played_on;
  end if;

  -- Validate every court upfront before touching any row.
  for v_item in select * from jsonb_array_elements(p_courts) loop
    v_court_no := (v_item->>'court_no')::smallint;
    v_t1p1     := (v_item->>'t1p1')::uuid;
    v_t1p2     := (v_item->>'t1p2')::uuid;
    v_t2p1     := (v_item->>'t2p1')::uuid;
    v_t2p2     := (v_item->>'t2p2')::uuid;

    if v_court_no is null or v_court_no < 1 then
      raise exception 'Every court needs a valid court number';
    end if;
    if v_court_no = any(v_seen_courts) then
      raise exception 'Duplicate court number: %', v_court_no;
    end if;
    v_seen_courts := array_append(v_seen_courts, v_court_no);

    if v_t1p1 is null or v_t1p2 is null or v_t2p1 is null or v_t2p2 is null then
      raise exception 'Court % must have all four players selected', v_court_no;
    end if;

    foreach v_player in array array[v_t1p1, v_t1p2, v_t2p1, v_t2p2] loop
      if v_player = any(v_seen_players) then
        raise exception 'A player cannot be assigned twice on the same night';
      end if;
      if not exists (select 1 from public.members where id = v_player) then
        raise exception 'Unknown player id on Court %', v_court_no;
      end if;
      v_seen_players := array_append(v_seen_players, v_player);
    end loop;
  end loop;

  -- Lock the remaining live courts for this night.
  perform 1
     from public.scheduled_courts
    where played_on = p_played_on
      and status <> 'void'
      for update;

  -- Apply per-court updates.
  for v_item in select * from jsonb_array_elements(p_courts) loop
    v_court_no := (v_item->>'court_no')::smallint;
    v_t1p1     := (v_item->>'t1p1')::uuid;
    v_t1p2     := (v_item->>'t1p2')::uuid;
    v_t2p1     := (v_item->>'t2p1')::uuid;
    v_t2p2     := (v_item->>'t2p2')::uuid;
    v_loc      := coalesce(nullif(btrim(v_item->>'location'), ''), 'Woodway CC');
    v_time     := coalesce(nullif(btrim(v_item->>'time'), ''), '7:00 PM');

    select *
      into v_old
      from public.scheduled_courts
     where played_on = p_played_on
       and court_no  = v_court_no
       and status   <> 'void'
     limit 1;

    if not found then
      -- Newly added court slot.
      insert into public.scheduled_courts (
        season, played_on, week_label, court_no,
        t1p1, t1p2, t2p1, t2p2, location, start_time, closes_at
      ) values (
        v_season, p_played_on, v_week_label, v_court_no,
        v_t1p1, v_t1p2, v_t2p1, v_t2p2, v_loc, v_time,
        public.court_closes_at(p_played_on, v_time)
      );
      v_players_chg := array_append(v_players_chg, v_court_no);
      continue;
    end if;

    -- Same exact two partnerships (side 1 = side 1 & side 2 = side 2)?
    -- Note: swapping side 1 and side 2 flips the meaning of wager_offers.side,
    -- so we require each side to keep its own partnership for an in-place
    -- wager-preserving edit.
    v_same_pairs := (
      public.pair_key(v_old.t1p1, v_old.t1p2) = public.pair_key(v_t1p1, v_t1p2)
      and public.pair_key(v_old.t2p1, v_old.t2p2) = public.pair_key(v_t2p1, v_t2p2)
    );

    if v_same_pairs then
      if coalesce(v_old.location, '') <> v_loc or coalesce(v_old.start_time, '') <> v_time then
        update public.scheduled_courts
           set location   = v_loc,
               start_time = v_time
         where id = v_old.id;
        v_venue_chg := array_append(v_venue_chg, v_court_no);
      end if;
    else
      v_players_chg := array_append(v_players_chg, v_court_no);

      -- Does this court have any wager offers pointing at it?
      select exists (
        select 1 from public.wager_offers where court_id = v_old.id
      ) into v_has_offers;

      if v_has_offers then
        -- Count matched fills that are being voided with this court.
        select count(*) into v_n
          from public.wager_fills f
          join public.wager_offers o on o.id = f.offer_id
         where o.court_id = v_old.id
           and o.status  <> 'void';
        v_fill_voided := v_fill_voided + v_n;

        -- Expire any pending counter-offers on this court's offers.
        update public.wager_counters
           set status      = 'expired',
               resolved_at = now()
         where offer_id in (select id from public.wager_offers where court_id = v_old.id)
           and status = 'pending';

        -- Void all non-void offers on this court.
        update public.wager_offers
           set status = 'void'
         where court_id = v_old.id
           and status  <> 'void';
        get diagnostics v_n = row_count;
        v_off_voided := v_off_voided + v_n;

        -- Mark the old court row void (never delete it, so voided offers keep
        -- pointing at the pairing they were actually made on).
        update public.scheduled_courts
           set status = 'void'
         where id = v_old.id;

        -- Insert the fresh open court row for the new pairing.
        insert into public.scheduled_courts (
          season, played_on, week_label, court_no,
          t1p1, t1p2, t2p1, t2p2, location, start_time, closes_at
        ) values (
          v_old.season, v_old.played_on, v_old.week_label, v_court_no,
          v_t1p1, v_t1p2, v_t2p1, v_t2p2, v_loc, v_time,
          v_old.closes_at
        );
      else
        -- Zero offers on this court — safe to update in place.
        update public.scheduled_courts
           set t1p1       = v_t1p1,
               t1p2       = v_t1p2,
               t2p1       = v_t2p1,
               t2p2       = v_t2p2,
               location   = v_loc,
               start_time = v_time
         where id = v_old.id;
      end if;
    end if;
  end loop;

  -- Rebuild scheduled_matches.courts jsonb directly from live scheduled_courts
  -- rows so the home page, score entry modal, and wagers board stay 100% in sync.
  select jsonb_agg(
           jsonb_build_object(
             'team1',    jsonb_build_array(m1.full_name, m2.full_name),
             'team2',    jsonb_build_array(m3.full_name, m4.full_name),
             'location', coalesce(c.location, 'Woodway CC'),
             'time',     coalesce(c.start_time, '7:00 PM')
           )
           order by c.court_no
         )
    into v_new_json
    from public.scheduled_courts c
    join public.members m1 on m1.id = c.t1p1
    join public.members m2 on m2.id = c.t1p2
    join public.members m3 on m3.id = c.t2p1
    join public.members m4 on m4.id = c.t2p2
   where c.played_on = p_played_on
     and c.status   <> 'void';

  insert into public.scheduled_matches (played_on, week_label, courts)
  values (p_played_on, coalesce(v_week_label, ''), coalesce(v_new_json, '[]'::jsonb))
  on conflict (played_on) do update
    set courts = excluded.courts;

  -- Optionally mark subbed-out players unavailable in `availability` (only
  -- touches rows that already exist, matching sub-moyers-for-rayhill.sql).
  if p_mark_unavailable is not null and array_length(p_mark_unavailable, 1) > 0 then
    update public.availability
       set is_available = false
     where week_start = p_played_on
       and member_id  = any(p_mark_unavailable);
    get diagnostics v_unavail_n = row_count;
  end if;

  return jsonb_build_object(
    'courts_players_changed', to_jsonb(v_players_chg),
    'courts_venue_changed',   to_jsonb(v_venue_chg),
    'offers_voided',          v_off_voided,
    'fills_voided',           v_fill_voided,
    'marked_unavailable',     v_unavail_n
  );
end;
$$;

revoke all     on function public.update_scheduled_night(date, jsonb, uuid[]) from public, anon;
grant  execute on function public.update_scheduled_night(date, jsonb, uuid[]) to   authenticated;

commit;

-- ---------------------------------------------------------------------
--  VERIFY — run after COMMIT
-- ---------------------------------------------------------------------
select proname, pg_get_function_identity_arguments(oid) as args
  from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname = 'update_scheduled_night';

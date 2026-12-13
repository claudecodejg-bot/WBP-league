-- Dec 14, 2026: Courts 1 and 2 move to MSX. Courts 3 and 4 stay at
-- Woodway CC.
--
-- TWO TABLES, ALWAYS. scheduled_matches carries the pairing card the
-- home page and score entry read; scheduled_courts carries the rows the
-- wager board reads. Editing one and not the other is how the site ends
-- up telling two different stories about the same night.
--
-- NOTHING IS VOIDED. A venue change does not touch who is playing or
-- what anybody laid, so every open offer and every struck bet stands.
-- This is only where they are playing it.

begin;

-- The array index is court_no - 1. Check that before writing to it: if
-- the card were ever reordered, '{0,location}' would quietly move the
-- wrong court.
do $$
declare
  c jsonb;
begin
  select courts into c from scheduled_matches where played_on = '2026-12-14';

  if c is null then
    raise exception 'No scheduled_matches row for 2026-12-14';
  end if;

  if c->0->'team1'->>0 <> 'Brown' or c->1->'team1'->>0 <> 'Adams' then
    raise exception
      'Card is not in the order this script expects (slot 1 = %, slot 2 = %)',
      c->0->'team1', c->1->'team1';
  end if;
end $$;

update scheduled_matches
   set courts = jsonb_set(
                  jsonb_set(courts, '{0,location}', '"MSX"'),
                  '{1,location}', '"MSX"')
 where played_on = '2026-12-14';

-- The void Court 2 row -- the pre-Moyers one -- is moved as well, so no
-- row anywhere still names the old venue for a court that is not there
-- any more. It is not drawn on the board, but it is the record of that
-- court and should not disagree with the live one about the place.
update scheduled_courts
   set location = 'MSX'
 where played_on = '2026-12-14'
   and court_no in (1, 2);

commit;

-- What it should read afterwards: MSX, MSX, Woodway CC, Woodway CC.
select court_no, status, location, start_time
  from scheduled_courts
 where played_on = '2026-12-14'
 order by court_no, status;

select jsonb_path_query_array(courts, '$[*].location') as card_locations
  from scheduled_matches
 where played_on = '2026-12-14';

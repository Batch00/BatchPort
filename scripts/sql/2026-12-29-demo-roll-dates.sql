-- Keep the public demo account's dates current.
--
-- Run this in the Supabase dashboard SQL editor, AFTER adding the new trip:
--   npm run seed-demo -- --add-trip "Singapore to Borneo"
-- It stops without changing anything if that trip is missing. Safe to re-run.
--
-- Section 1 runs once: it completes "Fjords and Midnight Sun" and rewords two
-- notes. Section 2 adds batchport.roll_demo_dates(), which runs every night:
--   - "Singapore to Borneo" slides so that today is always its fifth day.
--   - Completed trips, their expenses and the US places all move forward by the
--     same number of years, once the newest trip's anniversary has passed.
--   - A planned trip, or a bucket list target date, moves forward by whole
--     years whenever it is less than 30 days away.
-- Only the demo account's rows are ever touched.

begin;

-- 1. One-time changes --------------------------------------------------------

do $$
declare
  demo constant uuid := '703fbe07-db8a-41bd-bdee-928c2fa88107';
  fjords uuid;
begin
  if not exists (
    select 1 from batchport.trips where user_id = demo and name = 'Singapore to Borneo'
  ) then
    raise exception 'The demo has no "Singapore to Borneo" trip yet. Add it first (see the top of this file). Nothing was changed.';
  end if;

  select id into strict fjords
  from batchport.trips where user_id = demo and name = 'Fjords and Midnight Sun';

  update batchport.trips set status = 'completed' where id = fjords;

  update batchport.experiences e
  set status = 'done',
      rating = v.rating,
      visited_date = d.arrival_date + (e.planned_day - 1)
  from (values
    ('Naeroyfjord kayak', 10), ('Stegastein viewpoint', 9),
    ('Aegir Brewpub dinner', 8), ('Brekkefossen hike', 7),
    ('Midnight sun at Fjellheisen', 10), ('Arctic Cathedral', 8),
    ('Whale safari', 7), ('Sami reindeer camp', 8), ('Emmas Drommekjokken', 9)
  ) as v (name, rating), batchport.destinations d
  where e.user_id = demo and e.status = 'planned' and e.name = v.name
    and d.id = e.destination_id and d.trip_id = fjords;

  update batchport.trips
  set notes = 'Six days squeezed around a Friday off. Short trips can still be big ones.'
  where user_id = demo and name = 'Dia de Muertos Long Weekend';

  update batchport.transport_legs
  set notes = 'Still snow on the Hardangervidda in July.'
  where user_id = demo and trip_id = fjords
    and notes = 'Snow on the Hardangervidda in June.';
end
$$;

-- 2. The nightly job ---------------------------------------------------------

create or replace function batchport.roll_demo_dates()
returns text
language plpgsql
set search_path = ''
as $$
declare
  demo constant uuid := '703fbe07-db8a-41bd-bdee-928c2fa88107';
  today constant date := (now() at time zone 'America/Chicago')::date;
  yr constant interval := interval '1 year';
  trip record;
  n integer;
  moved text := '';
begin
  -- The current trip: today is day 5
  for trip in
    select id, name, (today - 4) - start_date as days from batchport.trips
    where user_id = demo and name = 'Singapore to Borneo'
  loop
    if trip.days <> 0 then
      update batchport.trips
      set start_date = start_date + trip.days, end_date = end_date + trip.days
      where id = trip.id;
      update batchport.experiences
      set visited_date = visited_date + trip.days
      where destination_id in (select id from batchport.destinations where trip_id = trip.id);
      update batchport.destinations
      set arrival_date = arrival_date + trip.days, departure_date = departure_date + trip.days
      where trip_id = trip.id;
      moved := moved || format('%s: %s days. ', trip.name, trip.days);
    end if;
  end loop;

  -- Completed trips and places, all together. Ten days after the anniversary, so
  -- the newest of them never overlaps the current trip.
  select count(*) into n
  from generate_series(1, 100) y
  where (select max(end_date) from batchport.trips where user_id = demo and status = 'completed')
        + y * yr <= today - 10;
  if n > 0 then
    update batchport.expenses set spent_on = (spent_on + n * yr)::date
    where trip_id in (select id from batchport.trips where user_id = demo and status = 'completed');
    update batchport.journal_entries set entry_date = (entry_date + n * yr)::date
    where trip_id in (select id from batchport.trips where user_id = demo and status = 'completed');
    update batchport.experiences set visited_date = (visited_date + n * yr)::date
    where destination_id in (
      select d.id from batchport.destinations d join batchport.trips t on t.id = d.trip_id
      where t.user_id = demo and t.status = 'completed');
    update batchport.destinations
    set arrival_date = (arrival_date + n * yr)::date, departure_date = (departure_date + n * yr)::date
    where trip_id in (select id from batchport.trips where user_id = demo and status = 'completed');
    update batchport.trips
    set start_date = (start_date + n * yr)::date, end_date = (end_date + n * yr)::date
    where user_id = demo and status = 'completed';
    update batchport.place_visits
    set visit_date = (visit_date + n * yr)::date, end_date = (end_date + n * yr)::date
    where user_id = demo;
    update batchport.bucket_list set fulfilled_at = fulfilled_at + n * yr
    where user_id = demo and fulfilled_at is not null;
    moved := moved || format('Completed trips and places: %s years. ', n);
  end if;

  -- Planned trips, each on its own
  for trip in
    select t.id, t.name, t.start_date from batchport.trips t
    where t.user_id = demo and t.status = 'planned' and t.start_date < today + 30
  loop
    select min(y) into n from generate_series(1, 100) y where trip.start_date + y * yr >= today + 30;
    update batchport.destinations
    set arrival_date = (arrival_date + n * yr)::date, departure_date = (departure_date + n * yr)::date
    where trip_id = trip.id;
    update batchport.trips
    set start_date = (start_date + n * yr)::date, end_date = (end_date + n * yr)::date
    where id = trip.id;
    moved := moved || format('%s: %s years. ', trip.name, n);
  end loop;

  -- Bucket list target dates
  update batchport.bucket_list b
  set target_date = (b.target_date + (
    select min(y) from generate_series(1, 100) y where b.target_date + y * yr >= today + 30
  ) * yr)::date
  where b.user_id = demo and b.fulfilled_at is null and b.target_date < today + 30;

  return coalesce(nullif(moved, ''), 'Nothing to move.');
end;
$$;

revoke execute on function batchport.roll_demo_dates() from public, anon, authenticated, service_role;

select cron.schedule('demo-roll-batchport', '20 9 * * *', 'select batchport.roll_demo_dates()');

select batchport.roll_demo_dates();

commit;

-- The result: every demo trip, newest first
select t.name, t.status, t.start_date, t.end_date,
  count(distinct d.id) as stops,
  count(e.id) filter (where e.status = 'done') as done,
  count(e.id) filter (where e.status = 'planned') as planned
from batchport.trips t
left join batchport.destinations d on d.trip_id = t.id
left join batchport.experiences e on e.destination_id = d.id
where t.user_id = '703fbe07-db8a-41bd-bdee-928c2fa88107'
group by t.id, t.name, t.status, t.start_date, t.end_date
order by t.start_date desc;

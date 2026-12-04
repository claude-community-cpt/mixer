-- Host controls for running the room: a timer that can be paused, a slide on
-- the big screen, and a topic picked without the wheel.

alter table public.events
  -- Seconds left on a paused timer. While it is set, round_ends_at is null.
  add column paused_left integer,
  -- The slide the big screen shows in place of the event. Null shows the event.
  add column slide integer;

-- True when a host chose the round's topic without spinning the wheel.
alter table public.rounds add column picked boolean not null default false;

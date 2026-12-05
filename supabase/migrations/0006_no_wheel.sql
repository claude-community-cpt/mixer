-- An event can run without the wheel: when voting closes, the topic with the
-- most votes is the round's topic. The wheel stays the default.
alter table public.events add column if not exists wheel boolean not null default true;

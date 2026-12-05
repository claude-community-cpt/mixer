-- Links shown as QR codes on the "Stay in touch" slide, as a list of
-- { "label", "note", "url" }. Kept on the event so that an invite link is
-- never written into the code. Empty means the slide shows the join page.
alter table public.events add column if not exists links jsonb not null default '[]'::jsonb;

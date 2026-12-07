-- Keepsake cards that guests make their own, and can have emailed to them.
--
-- card_bylines: lines a host offers for the card at this event, as a list of
-- text. Guests can pick one, pick a line that goes with their sticker, or
-- write their own. Empty means only the built-in lines are offered.
alter table public.events add column if not exists card_bylines jsonb not null default '[]'::jsonb;

-- How many times this guest has had their card emailed, so one phone cannot
-- send without end. The address itself is never stored: it is checked against
-- the fingerprint the guest signed in with, used for the one email and dropped.
alter table public.guests add column if not exists card_emails integer not null default 0;

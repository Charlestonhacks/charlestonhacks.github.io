create table if not exists public.newsletter_story_history (
  canonical_url text primary key check (canonical_url ~ '^https://[^[:space:]]+$'),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  last_published_at timestamptz not null default now(),
  last_published_by uuid references auth.users(id) on delete set null,
  last_subject text not null check (char_length(btrim(last_subject)) between 1 and 180),
  appearances integer not null default 1 check (appearances >= 1),
  created_at timestamptz not null default now()
);
alter table public.newsletter_story_history enable row level security;
revoke all on table public.newsletter_story_history from anon, authenticated;
grant all on table public.newsletter_story_history to service_role;
create index if not exists newsletter_story_history_published_at_idx
  on public.newsletter_story_history (last_published_at desc);

-- Seed stories the editor has already identified as repeated in recent issues.
-- These are historical exclusions, not a claim that this migration published them.
insert into public.newsletter_story_history
  (canonical_url, title, last_published_at, last_subject, appearances)
values
  ('https://www.serval.com/blog/new-york-austin-charleston',
   'We''re opening offices in New York, Austin, and Charleston.',
   now(), 'Previously featured before story-history tracking', 1),
  ('https://www.governor.sc.gov/news/2026-12/aithelite-selects-charleston-county-us-headquarters',
   'AithELITE selects Charleston County for US headquarters',
   now(), 'Previously featured before story-history tracking', 1)
on conflict (canonical_url) do nothing;

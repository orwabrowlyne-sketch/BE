-- B&E database setup. Run once: Supabase > SQL Editor > New query > paste > Run.
-- BEFORE running: scroll to the bottom and replace the two emails with the ones
-- you created under Authentication > Users.

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('her', 'him'))
);
create table public.cycle (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table public.messages (
  id bigint generated always as identity primary key,
  sender uuid not null default auth.uid() references auth.users(id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);

alter table public.profiles enable row level security;
alter table public.cycle enable row level security;
alter table public.messages enable row level security;

create function public.is_her() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'her')
$$;

-- Everyone can see their own role
create policy "own role" on public.profiles for select to authenticated using (id = auth.uid());

-- Both of you can read the cycle, but ONLY her account can write it
create policy "read cycle" on public.cycle for select to authenticated using (true);
create policy "her adds cycle" on public.cycle for insert to authenticated with check (public.is_her());
create policy "her edits cycle" on public.cycle for update to authenticated
  using (public.is_her()) with check (public.is_her());

-- Chat: signed-in users read and send; you can only mark your partner's messages as read
create policy "read chat" on public.messages for select to authenticated using (true);
create policy "send chat" on public.messages for insert to authenticated with check (sender = auth.uid());
create policy "mark read" on public.messages for update to authenticated
  using (sender <> auth.uid()) with check (sender <> auth.uid());

revoke all on public.profiles, public.cycle, public.messages from anon;
revoke update on public.messages from authenticated;
grant update (read_at) on public.messages to authenticated;

alter publication supabase_realtime add table public.messages, public.cycle;

-- ALBUM LINK: one shared Google Photos link that either of you can set
create table public.shared (
  id int primary key default 1 check (id = 1),
  album text check (album is null or album ~ '^https://(photos\.app\.goo\.gl|photos\.google\.com)/'),
  updated_at timestamptz not null default now()
);
alter table public.shared enable row level security;
create policy "read shared" on public.shared for select to authenticated using (true);
create policy "add shared" on public.shared for insert to authenticated with check (true);
create policy "edit shared" on public.shared for update to authenticated using (true) with check (true);
revoke all on public.shared from anon;
alter publication supabase_realtime add table public.shared;

-- ROLES: replace both emails, then run
insert into public.profiles (id, role) select id, 'her' from auth.users where email = 'HER_EMAIL_HERE'
  on conflict (id) do update set role = excluded.role;
insert into public.profiles (id, role) select id, 'him' from auth.users where email = 'HIS_EMAIL_HERE'
  on conflict (id) do update set role = excluded.role;

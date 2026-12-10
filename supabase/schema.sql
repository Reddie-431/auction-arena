-- AUCTION ARENA: Supabase schema + secure multiplayer actions
-- Run this entire file once in Supabase Dashboard -> SQL Editor.
-- Guest access uses Supabase Anonymous Sign-ins. Enable it under Authentication -> Sign In / Providers.

create extension if not exists pgcrypto;

create table if not exists public.auction_players (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null,
  country text not null default 'India',
  speciality text not null default '',
  base_price numeric(10,2) not null check (base_price >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.auction_rooms (
  id uuid primary key default gen_random_uuid(),
  code varchar(6) not null unique,
  name text not null,
  host_user_id uuid not null references auth.users(id) on delete cascade,
  phase text not null default 'lobby' check (phase in ('lobby','live','complete')),
  created_at timestamptz not null default now()
);

create table if not exists public.auction_teams (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  budget numeric(10,2) not null default 120.00 check (budget >= 0),
  spent numeric(10,2) not null default 0.00 check (spent >= 0),
  max_players integer not null default 25 check (max_players > 0),
  created_at timestamptz not null default now(),
  unique (room_id, name),
  unique (room_id, id)
);

create table if not exists public.auction_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_id uuid not null,
  display_name text not null,
  is_host boolean not null default false,
  created_at timestamptz not null default now(),
  unique (room_id, user_id),
  constraint auction_members_team_room_fk foreign key (room_id, team_id)
    references public.auction_teams(room_id, id) on delete cascade
);

create table if not exists public.auction_player_states (
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  player_id uuid not null references public.auction_players(id) on delete cascade,
  status text not null default 'available' check (status in ('available','current','sold','unsold')),
  sold_price numeric(10,2),
  sold_team_id uuid references public.auction_teams(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (room_id, player_id)
);

create table if not exists public.auction_sessions (
  room_id uuid primary key references public.auction_rooms(id) on delete cascade,
  current_player_id uuid references public.auction_players(id) on delete set null,
  current_bid numeric(10,2) not null default 0.00,
  current_team_id uuid references public.auction_teams(id) on delete set null,
  ends_at timestamptz,
  lot_status text not null default 'idle' check (lot_status in ('idle','active','sold','unsold')),
  lot_number integer not null default 0,
  min_increment numeric(10,2) not null default 0.05 check (min_increment > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.auction_bids (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  player_id uuid not null references public.auction_players(id),
  team_id uuid not null references public.auction_teams(id),
  user_id uuid not null references auth.users(id),
  amount numeric(10,2) not null check (amount > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.auction_squads (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.auction_rooms(id) on delete cascade,
  team_id uuid not null references public.auction_teams(id),
  player_id uuid not null references public.auction_players(id),
  price numeric(10,2) not null check (price > 0),
  created_at timestamptz not null default now(),
  unique (room_id, player_id)
);

create unique index if not exists auction_players_name_unique on public.auction_players(lower(name));
create index if not exists auction_members_room_idx on public.auction_members(room_id);
create index if not exists auction_teams_room_idx on public.auction_teams(room_id);
create index if not exists auction_states_room_status_idx on public.auction_player_states(room_id, status);
create index if not exists auction_bids_room_created_idx on public.auction_bids(room_id, created_at desc);
create index if not exists auction_squads_team_idx on public.auction_squads(team_id);

-- A SECURITY DEFINER helper avoids recursive RLS checks when policies inspect membership.
create or replace function public.is_auction_room_member(p_room_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.auction_members m
    where m.room_id = p_room_id and m.user_id = auth.uid()
  );
$$;

alter table public.auction_players enable row level security;
alter table public.auction_rooms enable row level security;
alter table public.auction_teams enable row level security;
alter table public.auction_members enable row level security;
alter table public.auction_player_states enable row level security;
alter table public.auction_sessions enable row level security;
alter table public.auction_bids enable row level security;
alter table public.auction_squads enable row level security;

drop policy if exists "players readable by signed-in guests" on public.auction_players;
create policy "players readable by signed-in guests" on public.auction_players
  for select to authenticated using (true);

drop policy if exists "room members can read room" on public.auction_rooms;
create policy "room members can read room" on public.auction_rooms
  for select to authenticated using (public.is_auction_room_member(id));

drop policy if exists "room members can read teams" on public.auction_teams;
create policy "room members can read teams" on public.auction_teams
  for select to authenticated using (public.is_auction_room_member(room_id));

drop policy if exists "room members can read members" on public.auction_members;
create policy "room members can read members" on public.auction_members
  for select to authenticated using (public.is_auction_room_member(room_id));

drop policy if exists "room members can read player states" on public.auction_player_states;
create policy "room members can read player states" on public.auction_player_states
  for select to authenticated using (public.is_auction_room_member(room_id));

drop policy if exists "room members can read sessions" on public.auction_sessions;
create policy "room members can read sessions" on public.auction_sessions
  for select to authenticated using (public.is_auction_room_member(room_id));

drop policy if exists "room members can read bids" on public.auction_bids;
create policy "room members can read bids" on public.auction_bids
  for select to authenticated using (public.is_auction_room_member(room_id));

drop policy if exists "room members can read squads" on public.auction_squads;
create policy "room members can read squads" on public.auction_squads
  for select to authenticated using (public.is_auction_room_member(room_id));

-- No direct browser writes are permitted. All state changes go through the checked RPC functions below.
grant select on public.auction_players, public.auction_rooms, public.auction_teams,
  public.auction_members, public.auction_player_states, public.auction_sessions,
  public.auction_bids, public.auction_squads to authenticated;
grant execute on function public.is_auction_room_member(uuid) to authenticated;

create or replace function public.create_auction_room(
  p_room_name text,
  p_display_name text,
  p_team_name text
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_room_id uuid;
  v_team_id uuid;
  v_code text;
begin
  if v_user is null then raise exception 'Please reconnect and try again.'; end if;
  if length(trim(coalesce(p_room_name,''))) < 3 then raise exception 'Room name must contain at least 3 characters.'; end if;
  if length(trim(coalesce(p_display_name,''))) < 2 then raise exception 'Your name must contain at least 2 characters.'; end if;
  if length(trim(coalesce(p_team_name,''))) < 2 then raise exception 'Team name must contain at least 2 characters.'; end if;

  loop
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.auction_rooms where code = v_code);
  end loop;

  insert into public.auction_rooms(code, name, host_user_id)
  values (v_code, trim(p_room_name), v_user)
  returning id into v_room_id;

  insert into public.auction_teams(room_id, owner_user_id, name)
  values (v_room_id, v_user, trim(p_team_name))
  returning id into v_team_id;

  insert into public.auction_members(room_id, user_id, team_id, display_name, is_host)
  values (v_room_id, v_user, v_team_id, trim(p_display_name), true);

  insert into public.auction_sessions(room_id) values (v_room_id);
  insert into public.auction_player_states(room_id, player_id)
  select v_room_id, id from public.auction_players;

  return jsonb_build_object('room_id', v_room_id, 'team_id', v_team_id, 'code', v_code, 'is_host', true);
end;
$$;

create or replace function public.join_auction_room(
  p_code text,
  p_display_name text,
  p_team_name text
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_room public.auction_rooms%rowtype;
  v_team_id uuid;
  v_existing public.auction_members%rowtype;
begin
  if v_user is null then raise exception 'Please reconnect and try again.'; end if;
  if length(trim(coalesce(p_display_name,''))) < 2 then raise exception 'Your name must contain at least 2 characters.'; end if;
  if length(trim(coalesce(p_team_name,''))) < 2 then raise exception 'Team name must contain at least 2 characters.'; end if;

  select * into v_room from public.auction_rooms where code = upper(trim(p_code)) for update;
  if not found then raise exception 'Room code not found. Check the six-character invite code.'; end if;
  if v_room.phase = 'complete' then raise exception 'This auction has already finished.'; end if;

  select * into v_existing from public.auction_members where room_id = v_room.id and user_id = v_user;
  if found then
    return jsonb_build_object('room_id', v_room.id, 'team_id', v_existing.team_id, 'code', v_room.code, 'is_host', v_existing.is_host);
  end if;

  if (select count(*) from public.auction_teams where room_id = v_room.id) >= 10 then
    raise exception 'This room already has 10 teams.';
  end if;

  insert into public.auction_teams(room_id, owner_user_id, name)
  values (v_room.id, v_user, trim(p_team_name))
  returning id into v_team_id;

  insert into public.auction_members(room_id, user_id, team_id, display_name, is_host)
  values (v_room.id, v_user, v_team_id, trim(p_display_name), false);

  return jsonb_build_object('room_id', v_room.id, 'team_id', v_team_id, 'code', v_room.code, 'is_host', false);
exception
  when unique_violation then raise exception 'That team name is already taken in this room. Choose another name.';
end;
$$;

create or replace function public.start_auction(p_room_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_room public.auction_rooms%rowtype;
begin
  select * into v_room from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Auction room not found.'; end if;
  if v_room.host_user_id <> auth.uid() then raise exception 'Only the host can start the auction.'; end if;
  if v_room.phase <> 'lobby' then raise exception 'This auction has already started.'; end if;
  if (select count(*) from public.auction_teams where room_id = p_room_id) < 2 then
    raise exception 'At least two teams must join before the auction starts.';
  end if;
  update public.auction_rooms set phase = 'live' where id = p_room_id;
end;
$$;

create or replace function public.nominate_next_player(p_room_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_room public.auction_rooms%rowtype;
  v_session public.auction_sessions%rowtype;
  v_player public.auction_players%rowtype;
begin
  select * into v_room from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Auction room not found.'; end if;
  if v_room.host_user_id <> auth.uid() then raise exception 'Only the host can nominate players.'; end if;
  if v_room.phase <> 'live' then raise exception 'Start the auction first.'; end if;

  select * into v_session from public.auction_sessions where room_id = p_room_id for update;
  if v_session.lot_status = 'active' then raise exception 'Close the current bidding before nominating another player.'; end if;

  select p.* into v_player
  from public.auction_player_states ps
  join public.auction_players p on p.id = ps.player_id
  where ps.room_id = p_room_id and ps.status = 'available'
  order by p.name
  limit 1;

  if not found then
    update public.auction_rooms set phase = 'complete' where id = p_room_id;
    return;
  end if;

  update public.auction_player_states
  set status = 'current', updated_at = now()
  where room_id = p_room_id and player_id = v_player.id;

  update public.auction_sessions
  set current_player_id = v_player.id,
      current_bid = v_player.base_price,
      current_team_id = null,
      ends_at = now() + interval '20 seconds',
      lot_status = 'active',
      lot_number = lot_number + 1,
      updated_at = now()
  where room_id = p_room_id;
end;
$$;

create or replace function public.place_auction_bid(p_room_id uuid)
returns numeric
language plpgsql security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_session public.auction_sessions%rowtype;
  v_member public.auction_members%rowtype;
  v_team public.auction_teams%rowtype;
  v_next_bid numeric(10,2);
begin
  if v_user is null then raise exception 'Please reconnect and try again.'; end if;
  select * into v_session from public.auction_sessions where room_id = p_room_id for update;
  if not found or v_session.lot_status <> 'active' then raise exception 'There is no active player to bid on.'; end if;
  if v_session.ends_at is null or v_session.ends_at <= now() then raise exception 'The bidding timer has expired.'; end if;

  select * into v_member from public.auction_members where room_id = p_room_id and user_id = v_user;
  if not found then raise exception 'Join this auction room before bidding.'; end if;
  if v_session.current_team_id = v_member.team_id then raise exception 'Your team already holds the highest bid.'; end if;

  select * into v_team from public.auction_teams where id = v_member.team_id and room_id = p_room_id for update;
  if not found then raise exception 'Your team could not be found.'; end if;

  v_next_bid := case when v_session.current_team_id is null
    then v_session.current_bid
    else v_session.current_bid + v_session.min_increment end;

  if v_next_bid > (v_team.budget - v_team.spent) then raise exception 'Your team does not have enough purse remaining for this bid.'; end if;
  if (select count(*) from public.auction_squads where team_id = v_team.id) >= v_team.max_players then
    raise exception 'Your team has reached its squad limit.';
  end if;

  insert into public.auction_bids(room_id, player_id, team_id, user_id, amount)
  values (p_room_id, v_session.current_player_id, v_team.id, v_user, v_next_bid);

  update public.auction_sessions
  set current_bid = v_next_bid,
      current_team_id = v_team.id,
      ends_at = now() + interval '20 seconds',
      updated_at = now()
  where room_id = p_room_id;

  return v_next_bid;
end;
$$;

create or replace function public.settle_current_lot(p_room_id uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  v_room public.auction_rooms%rowtype;
  v_session public.auction_sessions%rowtype;
  v_team public.auction_teams%rowtype;
  v_player_id uuid;
begin
  select * into v_room from public.auction_rooms where id = p_room_id for update;
  if not found then raise exception 'Auction room not found.'; end if;
  if v_room.host_user_id <> auth.uid() then raise exception 'Only the host can close bidding.'; end if;

  select * into v_session from public.auction_sessions where room_id = p_room_id for update;
  if v_session.lot_status <> 'active' then raise exception 'There is no active lot to close.'; end if;
  if v_session.ends_at > now() then raise exception 'The bidding timer is still running.'; end if;

  v_player_id := v_session.current_player_id;
  if v_session.current_team_id is not null then
    select * into v_team from public.auction_teams where id = v_session.current_team_id for update;
    if v_team.budget - v_team.spent < v_session.current_bid then raise exception 'Winning team no longer has enough purse.'; end if;
    if (select count(*) from public.auction_squads where team_id = v_team.id) >= v_team.max_players then raise exception 'Winning team has reached its squad limit.'; end if;

    insert into public.auction_squads(room_id, team_id, player_id, price)
    values (p_room_id, v_team.id, v_player_id, v_session.current_bid);

    update public.auction_teams set spent = spent + v_session.current_bid where id = v_team.id;
    update public.auction_player_states
    set status = 'sold', sold_price = v_session.current_bid, sold_team_id = v_team.id, updated_at = now()
    where room_id = p_room_id and player_id = v_player_id;

    update public.auction_sessions set lot_status = 'sold', ends_at = null, updated_at = now() where room_id = p_room_id;
    return 'sold';
  else
    update public.auction_player_states set status = 'unsold', updated_at = now()
    where room_id = p_room_id and player_id = v_player_id;
    update public.auction_sessions set lot_status = 'unsold', ends_at = null, updated_at = now() where room_id = p_room_id;
    return 'unsold';
  end if;
end;
$$;

revoke all on function public.create_auction_room(text,text,text) from public;
revoke all on function public.join_auction_room(text,text,text) from public;
revoke all on function public.start_auction(uuid) from public;
revoke all on function public.nominate_next_player(uuid) from public;
revoke all on function public.place_auction_bid(uuid) from public;
revoke all on function public.settle_current_lot(uuid) from public;
grant execute on function public.create_auction_room(text,text,text) to authenticated;
grant execute on function public.join_auction_room(text,text,text) to authenticated;
grant execute on function public.start_auction(uuid) to authenticated;
grant execute on function public.nominate_next_player(uuid) to authenticated;
grant execute on function public.place_auction_bid(uuid) to authenticated;
grant execute on function public.settle_current_lot(uuid) to authenticated;

-- Sample player pool. This is a starter pool, not a claim about current IPL team contracts.
insert into public.auction_players(name, role, country, speciality, base_price) values
  ('Virat Kohli', 'Batter', 'India', 'Right-hand top-order batter', 2.00),
  ('Rohit Sharma', 'Batter', 'India', 'Right-hand opening batter', 2.00),
  ('Suryakumar Yadav', 'Batter', 'India', 'Dynamic middle-order batter', 1.50),
  ('Shubman Gill', 'Batter', 'India', 'Right-hand opening batter', 1.50),
  ('Rishabh Pant', 'Wicketkeeper', 'India', 'Attacking wicketkeeper-batter', 2.00),
  ('Sanju Samson', 'Wicketkeeper', 'India', 'Wicketkeeper-batter', 1.50),
  ('Hardik Pandya', 'All-rounder', 'India', 'Seam-bowling all-rounder', 1.50),
  ('Ravindra Jadeja', 'All-rounder', 'India', 'Spin-bowling all-rounder', 1.50),
  ('Axar Patel', 'All-rounder', 'India', 'Left-arm spin all-rounder', 1.00),
  ('Jasprit Bumrah', 'Bowler', 'India', 'Right-arm fast bowler', 2.00),
  ('Mohammed Siraj', 'Bowler', 'India', 'Right-arm fast bowler', 1.00),
  ('Arshdeep Singh', 'Bowler', 'India', 'Left-arm fast bowler', 1.00),
  ('Kuldeep Yadav', 'Bowler', 'India', 'Left-arm wrist spinner', 1.00),
  ('Yuzvendra Chahal', 'Bowler', 'India', 'Leg-spin bowler', 1.00),
  ('Rashid Khan', 'Bowler', 'Afghanistan', 'Mystery leg-spinner', 1.50),
  ('Sunil Narine', 'All-rounder', 'West Indies', 'Spin-bowling all-rounder', 1.50),
  ('Andre Russell', 'All-rounder', 'West Indies', 'Power-hitting pace all-rounder', 1.50),
  ('Nicholas Pooran', 'Wicketkeeper', 'West Indies', 'Left-hand wicketkeeper-batter', 1.50),
  ('Jos Buttler', 'Wicketkeeper', 'England', 'Wicketkeeper-opener', 1.50),
  ('Travis Head', 'Batter', 'Australia', 'Left-hand opening batter', 1.50),
  ('Pat Cummins', 'Bowler', 'Australia', 'Right-arm fast bowler', 1.50),
  ('Mitchell Starc', 'Bowler', 'Australia', 'Left-arm fast bowler', 1.50),
  ('Trent Boult', 'Bowler', 'New Zealand', 'Left-arm fast bowler', 1.00),
  ('Heinrich Klaasen', 'Wicketkeeper', 'South Africa', 'Power-hitting wicketkeeper-batter', 1.50)
on conflict do nothing;

-- Enable Postgres Changes for live room updates (safe to re-run).
do $$
declare
  t text;
begin
  foreach t in array array[
    'auction_rooms','auction_members','auction_teams','auction_sessions',
    'auction_player_states','auction_squads','auction_bids'
  ] loop
    execute format('alter table public.%I replica identity full', t);
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

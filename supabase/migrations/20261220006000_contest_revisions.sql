begin;
create schema contest_private;
revoke all on schema contest_private from public,anon,authenticated;
create table contest_private.rules (
 id uuid primary key default gen_random_uuid(), competition_id uuid not null references public.competitions,
 season_id uuid references public.club_seasons, draw_token uuid not null default gen_random_uuid(),
 revision int not null, settings jsonb not null, approved_by uuid not null, approved_at timestamptz default now(),
 origin timestamptz not null, entrants uuid[] not null, areas uuid[] not null,
 unique(competition_id,revision)
);
create table contest_private.area (
 id uuid primary key default gen_random_uuid(),venue_id uuid not null references public.venues,
 label text not null,unique(venue_id,label)
);
create table contest_private.booking (
 fixture_id uuid primary key references public.fixtures,rule_id uuid not null references contest_private.rules,
 area_id uuid not null references contest_private.area,round_no int not null, pool text not null,sequence_no int not null,
 unique(rule_id,sequence_no)
);
-- Append only. Each version points to the canonical result and its frozen rules.
create table contest_private.detail (
 result_id uuid not null references public.results, version int not null, rule_id uuid not null references contest_private.rules,
 segments jsonb not null,events jsonb not null,actor uuid not null,recorded_at timestamptz not null default now(),
 primary key(result_id,version)
);
alter table contest_private.rules enable row level security;
alter table contest_private.area enable row level security;
alter table contest_private.booking enable row level security;
alter table contest_private.detail enable row level security;

-- This operator-only switch is independent of registration. Opt in after release approval.
create table contest_private.basketball_pilot (
 organisation_id uuid primary key check (organisation_id='c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid),
 enabled boolean not null default false
);
alter table contest_private.basketball_pilot enable row level security;
revoke all on contest_private.basketball_pilot from public,anon,authenticated,service_role;
insert into contest_private.basketball_pilot(organisation_id) values ('c9dfebb2-b512-4f51-a635-68c1038f8a88');

create function contest_private.pilot_enabled(org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from contest_private.basketball_pilot p
 join public.organisations o on o.id=p.organisation_id
 where p.organisation_id=org and p.enabled and o.status='active' and o.organisation_type='club')
$$;

-- Do not leave already published results visible through legacy public views on shutdown.
create function contest_private.withdraw_basketball() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.competitions c set published=false
 where c.organisation_id=old.organisation_id and c.published and exists(
   select from public.sports s where s.id=c.sport_id and s.slug='basketball');
 return old;
end $$;
create trigger withdraw_basketball after update of enabled on contest_private.basketball_pilot
 for each row when (old.enabled and not new.enabled) execute function contest_private.withdraw_basketball();
create trigger remove_basketball after delete on contest_private.basketball_pilot
 for each row execute function contest_private.withdraw_basketball();

create function public.basketball_pilot_access(org uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when m.role in ('super_admin','competition_manager') then jsonb_build_object('manager',true)
             when m.role='match_official' and a.competition_id is not null then
               jsonb_build_object('manager',false,'competition',a.competition_id) end
 from public.organisation_memberships m join public.profiles p on p.id=m.user_id
 left join lateral (
   select ca.competition_id from public.competition_team_official_assignments ca
   join public.competitions c on c.id=ca.competition_id and c.organisation_id=ca.organisation_id
   join public.sports s on s.id=c.sport_id and s.slug='basketball'
   where ca.organisation_id=m.organisation_id and ca.user_id=m.user_id limit 1
 ) a on true
 where m.organisation_id=org and m.user_id=auth.uid() and m.active and p.active
 and contest_private.pilot_enabled(org)
$$;
revoke all on function public.basketball_pilot_access(uuid) from public,anon,service_role;
grant execute on function public.basketball_pilot_access(uuid) to authenticated;

-- Guard writes through direct table grants, including owners of legacy security-definer paths.
create function contest_private.protect_sport() returns trigger
language plpgsql security definer set search_path='' as $$
declare org uuid; sport uuid;
begin
 if tg_op='DELETE' then org:=old.organisation_id; sport:=old.sport_id;
 else org:=new.organisation_id; sport:=new.sport_id; end if;
 if tg_op='UPDATE' and (new.sport_id is distinct from old.sport_id or new.organisation_id<>old.organisation_id)
 and exists(select from public.sports where slug='basketball' and id in (old.sport_id,new.sport_id))
 then raise exception 'Cannot transfer a basketball competition or change its sport';end if;
 if exists(select from public.sports where id=sport and slug='basketball') then
   if not contest_private.pilot_enabled(org) then
     if tg_op='UPDATE' and pg_trigger_depth()>1 and old.published and not new.published
        and (to_jsonb(old)-'published'-'updated_at')=(to_jsonb(new)-'published'-'updated_at') then return new;end if;
     raise exception 'Basketball pilot unavailable' using errcode='42501';
   end if;
   if not coalesce((public.basketball_pilot_access(org)->>'manager')::boolean,false)
   then raise exception 'Basketball manager required' using errcode='42501';end if;
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
create trigger protect_contest_sport before insert or update or delete on public.competitions
 for each row execute function contest_private.protect_sport();

create function public.contest_locked(cid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from contest_private.rules where competition_id=cid)
$$;
create function public.uses_contest_engine(cid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.competitions c join public.sports s on s.id=c.sport_id where c.id=cid and s.slug='basketball')
$$;
create function public.contest_admin_scope(org uuid, sport uuid) returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select from public.sports s where s.id=sport and s.slug='basketball')
 or coalesce((public.basketball_pilot_access(org)->>'manager')::boolean,false)
$$;
create function public.contest_entry_scope(cid uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.competitions c where c.id=cid and public.contest_admin_scope(c.organisation_id,c.sport_id))
$$;
revoke all on function public.contest_entry_scope(uuid) from public;
grant execute on function public.contest_entry_scope(uuid) to authenticated;
create policy contest_create on public.competitions as restrictive for insert to authenticated,anon
 with check(public.contest_admin_scope(organisation_id,sport_id));
create policy contest_scope on public.competitions as restrictive for update to authenticated,anon
 using(public.contest_admin_scope(organisation_id,sport_id)) with check(public.contest_admin_scope(organisation_id,sport_id));
create policy contest_delete on public.competitions as restrictive for delete to authenticated,anon
 using(public.contest_admin_scope(organisation_id,sport_id));
grant execute on function public.contest_locked(uuid), public.uses_contest_engine(uuid), public.contest_admin_scope(uuid,uuid) to anon,authenticated;
-- Before the draw, legacy organisation membership alone must not grant entrant management.
create policy contest_team_insert on public.competition_teams as restrictive for insert to authenticated
 with check(not public.uses_contest_engine(competition_id) or public.contest_entry_scope(competition_id));
create policy contest_team_update on public.competition_teams as restrictive for update to authenticated
 using(not public.uses_contest_engine(competition_id) or public.contest_entry_scope(competition_id))
 with check(not public.uses_contest_engine(competition_id) or public.contest_entry_scope(competition_id));
create policy contest_team_delete on public.competition_teams as restrictive for delete to authenticated
 using(not public.uses_contest_engine(competition_id) or public.contest_entry_scope(competition_id));
-- Narrow legacy permissive policies only for managed competitions.
do $$
declare t text; k text;
begin
 foreach t in array array['competitions','fixtures','results','competition_teams'] loop
 k:=case when t='competitions' then 'id' else 'competition_id' end;
 execute format('create policy contest_edit on public.%I as restrictive for update to authenticated,anon using(not public.contest_locked(%I)) with check(not public.contest_locked(%I))',t,k,k);
 execute format('create policy contest_remove on public.%I as restrictive for delete to authenticated,anon using(not public.contest_locked(%I))',t,k);
 if t in ('fixtures','results') then
 execute format('create policy contest_rpc_only on public.%I as restrictive for all to authenticated,anon using(not public.uses_contest_engine(competition_id)) with check(not public.uses_contest_engine(competition_id))',t);
 end if;
 if t<>'competitions' then
 execute format('create policy contest_add on public.%I as restrictive for insert to authenticated,anon with check(not public.contest_locked(competition_id))',t);
 end if;

 end loop;
end $$;

-- A public projection avoids granting catalogue or private team access to anonymous clients.
create function public.published_contests(org uuid) returns table(id uuid,name text,slug text,format text,start_date date,end_date date,description text,organisation_id uuid,sport_slug text)
language sql stable security definer set search_path='' as $$
 select c.id,c.name,c.slug,c.format::text,c.start_date,c.end_date,c.description,c.organisation_id,s.slug
 from public.competitions c join public.sports s on s.id=c.sport_id join public.organisations o on o.id=c.organisation_id
 where c.organisation_id=org and contest_private.pilot_enabled(org) and o.status='active' and o.public_site_enabled and c.status='ACTIVE' and c.published and exists(
 select from contest_private.rules r join contest_private.booking b on b.rule_id=r.id
 join public.fixtures f on f.id=b.fixture_id where r.competition_id=c.id and f.published)
$$;
revoke all on function public.published_contests(uuid) from public;
grant execute on function public.published_contests(uuid) to anon,authenticated;

-- The season FK is resolved once at approval. Never infer it from the latest roster.
create function contest_private.eligible_member(cid uuid, season uuid, member_id uuid)
returns boolean language plpgsql stable set search_path='' as $$
declare c public.competitions;
begin
 select * into strict c from public.competitions where id=cid;
 if not exists(
    select from public.club_squad_members m
    join public.club_team_seasons ts on ts.team_id=m.team_id and ts.season_id=m.season_id and ts.organisation_id=m.organisation_id
    join public.club_players p on p.id=m.player_id and p.organisation_id=m.organisation_id
    where m.id=member_id and m.organisation_id=c.organisation_id and m.season_id=season
      and m.active and m.registration_status='registered'
 ) then return false; end if;
 if c.eligibility_sex_rule is null and c.eligibility_born_from is null and c.eligibility_born_through is null then return true; end if;
 return (public.check_competition_participant_eligibility(cid,c.organisation_id,member_id)->>'status')='configured_checks_met';
exception when insufficient_privilege then return false;
end $$;

create function contest_private.validate_score(cid uuid,season uuid,cfg jsonb,score jsonb,org uuid,home uuid,away uuid)
returns int[] language plpgsql set search_path='' as $$
declare
 p jsonb; s jsonb; n int:=0; a int:=0; b int:=0; x int; y int;
 draws boolean:=(cfg->>'allowDraw')::boolean and cfg->>'stage'<>'Knockout';
begin
 if jsonb_typeof(score->'parts') is distinct from 'array' or jsonb_typeof(score->'shots') is distinct from 'array'
 or jsonb_array_length(score->'parts')<(cfg->>'periods')::int then raise exception 'Incomplete score'; end if;
 for s in select value from jsonb_array_elements(score->'shots') loop
 if not (cfg->>'detailed')::boolean or not coalesce(
 (s->'side' in ('0','1')) and (s->'value' in ('1','2','3')) and jsonb_typeof(s->'period')='number' and (s->>'period') ~ '^[0-9]+$'
 and (s->>'period')::int < jsonb_array_length(score->'parts') and exists(
 select from public.club_squad_members m join public.competition_teams ct on ct.team_id=m.team_id
 where ct.id=case s->>'side' when '0' then home else away end and m.organisation_id=org
 and m.id=(s->>'player')::uuid and contest_private.eligible_member(cid,season,m.id)),false)
 then raise exception 'Invalid shot or roster member';end if;
 end loop;
 for p in select value from jsonb_array_elements(score->'parts') loop
 if p::text !~ '^\[[0-9]+, [0-9]+\]$' then raise exception 'Invalid period'; end if;
 if n>=(cfg->>'periods')::int and (draws or a<>b) then raise exception 'Invalid overtime'; end if;
 x:=(p->>0)::int; y:=(p->>1)::int;
 if (cfg->>'detailed')::boolean and exists(
 select from generate_series(0,1) side where (p->>side)::int <> coalesce((select sum((e->>'value')::int)
 from jsonb_array_elements(score->'shots') e where (e->>'period')::int=n and (e->>'side')::int=side),0))
 then raise exception 'Shot totals differ';end if;
 a:=a+x;b:=b+y;n:=n+1;
 end loop;
 if not draws and a=b then raise exception 'Winner required'; end if;
 return array[a,b];
end $$;

create function public.contest_workspace(cid uuid,op text default 'read',payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c public.competitions; r contest_private.rules; cfg jsonb; manager boolean; spectator boolean:=op='public';
 entries uuid[]; areas uuid[]:='{}'; area uuid; venue uuid; item jsonb; f public.fixtures;
 games jsonb; seq int; rnd int; h uuid; a uuid; v int; idx int; starts timestamptz;
 result uuid; points int[]; pool text; expected uuid[]; used uuid[]:='{}'; n int; slots int; season_key uuid;
begin
 if op is null or op not in ('read','public','generate','revise','advance','score','publish','move') then raise exception 'Invalid action';end if;
 -- Serialise across competitions sharing courts. Re-read the current revision after taking the lock.
 if op not in ('read','public') then perform pg_advisory_xact_lock(6000,60); end if;
 select co.* into strict c from public.competitions co join public.sports s on s.id=co.sport_id where co.id=cid and s.slug='basketball';
 if not contest_private.pilot_enabled(c.organisation_id) then raise exception 'Basketball pilot unavailable' using errcode='42501';end if;
 manager:=public.can_manage_competition_fixture(cid) and not spectator;
 select * into r from contest_private.rules where competition_id=cid order by revision desc limit 1;
 if spectator then
 if not exists(select from public.published_contests(c.organisation_id) pc where pc.id=cid) or r.id is null or not exists(select from public.organisations where id=c.organisation_id and public_site_enabled) then raise exception 'Not published';end if;
 elsif not manager and (op not in ('score','read') or not exists(select from public.fixtures ff where ff.competition_id=cid and public.can_write_competition_match(cid,ff.id))) then raise exception 'Access denied';end if;
 if op in ('move','publish','advance','revise','score') and r.draw_token is distinct from (payload->>'drawToken')::uuid then
   raise exception 'Draw changed. Reload before saving.';
 end if;
 if op in ('generate','revise') then
 if op='generate' and (r.id is not null or exists(select from public.fixtures where competition_id=cid)) then raise exception 'Draw already exists';end if;
 if op='revise' and (r.id is null or r.id is distinct from (payload->>'revision')::uuid or exists(select from public.results where competition_id=cid)) then raise exception 'Revision frozen or stale';end if;
 cfg:=payload->'rules';
 if not coalesce(cfg->>'sport'='basketball' and cfg->>'stage'=case c.format when 'KNOCKOUT' then 'Knockout' when 'GROUP_AND_KNOCKOUT' then 'Groups' when 'LEAGUE' then 'League' when 'ROUND_ROBIN' then 'League' end
 and jsonb_typeof(cfg->'allowDraw')='boolean' and jsonb_typeof(cfg->'detailed')='boolean'
 and jsonb_typeof(cfg->'ties')='array' and cfg->'ties' <@ '["wins","difference","scored"]'::jsonb,false)
 then raise exception 'Invalid competition configuration';end if;
 foreach pool in array array['periods','minutes','overtime','reserve','buffer','rest','win','draw','loss'] loop
 if not coalesce(jsonb_typeof(cfg->pool)='number' and (cfg->>pool) ~ '^[0-9]{1,4}$' and (cfg->>pool)::int between
 case when pool in ('periods','minutes','overtime') then 1 else 0 end and case pool when 'periods' then 12 when 'minutes' then 120 when 'overtime' then 60 else 1440 end,false) then raise exception 'Invalid rule %',pool;end if;
 end loop;
 season_key:=r.season_id;
 if season_key is null then
   select case when count(*)=1 then (array_agg(id))[1] end into season_key from public.club_seasons cs
   where cs.organisation_id=c.organisation_id and nullif(btrim(c.season),'')=btrim(cs.season_label);
 end if;
 if (cfg->>'detailed')::boolean and season_key is null then raise exception 'Detailed scoring requires a unique matching club season label';end if;
 if op='revise' then
 insert into contest_private.rules(season_id,competition_id,revision,settings,approved_by,origin,entrants,areas)
 values(season_key,cid,r.revision+1,cfg,auth.uid(),r.origin,r.entrants,r.areas) returning * into r;
 update contest_private.booking set rule_id=r.id where rule_id=(payload->>'revision')::uuid;
 else
 entries:=array(select value::uuid from jsonb_array_elements_text(payload->'entries'));
 if cardinality(entries)<2 or cardinality(entries)<>(select count(*) from public.competition_teams ct join public.teams t on t.id=ct.team_id where ct.id=any(entries) and ct.competition_id=cid and t.organisation_id=c.organisation_id and ct.status in ('registered','confirmed')) then raise exception 'Select confirmed teams';end if;
 venue:=(payload->>'venue')::uuid;
 if not exists(select from public.venues where id=venue and organisation_id=c.organisation_id and (competition_id is null or competition_id=cid)) then raise exception 'Unknown venue'; end if;
 if not coalesce((payload->>'count')::int between 1 and 16,false) then raise exception 'Invalid area count';end if;
 for idx in 1..(payload->>'count')::int loop
 insert into contest_private.area(venue_id,label) values(venue,'Court '||idx) on conflict(venue_id,label) do update set label=excluded.label returning id into area;
 areas:=array_append(areas,area);
 end loop;
 insert into contest_private.rules(season_id,competition_id,revision,settings,approved_by,origin,entrants,areas)
 values(season_key,cid,1,cfg,auth.uid(),coalesce(c.start_date,current_date)::timestamp at time zone 'UTC',entries,areas) returning * into r;
 end if;
 elsif op not in ('read','public') and (r.id is null or r.id is distinct from (payload->>'revision')::uuid) then raise exception 'Reload rules';end if;
 cfg:=r.settings;
 slots:=(cfg->>'periods')::int*(cfg->>'minutes')::int+(cfg->>'reserve')::int+(cfg->>'buffer')::int;
 if op='revise' then update public.fixtures set duration_minutes=slots,published=false where competition_id=cid;
 elsif op in ('generate','advance','move') then
 select coalesce(max(round_no),0)+1,count(*) into rnd,seq from contest_private.booking where rule_id=r.id;
 expected:=r.entrants;
 if op='advance' then
 if cfg->>'stage'<>'Knockout' or exists(select from contest_private.booking b left join public.results z on z.fixture_id=b.fixture_id where b.rule_id=r.id and z.id is null) then raise exception 'Finish previous round';end if;
 expected:=array(select case when z.home_score>z.away_score then ff.home_competition_team_id else ff.away_competition_team_id end from contest_private.booking b join public.fixtures ff on ff.id=b.fixture_id join public.results z on z.fixture_id=ff.id where b.rule_id=r.id and b.round_no=rnd-1 order by b.sequence_no);
 if rnd=2 then expected:=array(select e from unnest(r.entrants) e where not exists(select from public.fixtures ff where ff.competition_id=cid and e in (ff.home_competition_team_id,ff.away_competition_team_id))) || expected; end if;
 end if;
 games:=payload->'games';
 if coalesce(jsonb_array_length(games),0)=0 then raise exception 'Empty draw';end if;
 if op<>'move' and cfg->>'stage'='Knockout' then
 n:=cardinality(expected);
 if n<2 then raise exception 'Already complete';end if;
 idx:=1;while idx<n loop idx:=idx*2;end loop;
 expected:=expected[(idx-n+1):n];
 end if;
 for item in select value from jsonb_array_elements(games) loop
 starts:=r.origin+make_interval(mins=>(item->>'start')::int);
 area:=r.areas[(item->>'court')::int];
 if area is null or starts is null or starts<r.origin then raise exception 'Invalid start or area';end if;
 select ar.venue_id into venue from contest_private.area ar join public.venues ve on ve.id=ar.venue_id
 where ar.id=area and ve.organisation_id=c.organisation_id and (ve.competition_id is null or ve.competition_id=cid);
 if venue is null then raise exception 'Unknown venue';end if;
 if op='move' then
 select ff.* into strict f from public.fixtures ff join contest_private.booking b on b.fixture_id=ff.id where ff.id=(item->>'id')::uuid and b.rule_id=r.id and not exists(select from public.results where fixture_id=ff.id);
 update public.fixtures set kickoff_time=starts,published=false where id=f.id;
 update contest_private.booking set area_id=area where fixture_id=f.id;
 else
 h:=(item->>'home')::uuid;a:=(item->>'away')::uuid;
 if not coalesce(h<>a and h=any(expected) and a=any(expected),false) then raise exception 'Invalid pair';end if;
 if cfg->>'stage'='Groups' then
 idx:=(cardinality(expected)+1)/2;
 if (array_position(expected,h)<=idx)<>(array_position(expected,a)<=idx) or item->>'group' is distinct from (case when array_position(expected,h)<=idx then 'Group A' else 'Group B' end) then raise exception 'Invalid pool';end if;
 elsif item->>'group' is distinct from cfg->>'stage' then raise exception 'Invalid stage';end if;
 if cfg->>'stage'='Knockout' then
 if array[h,a] && used or (item->>'round')::int<>rnd then raise exception 'Invalid knockout';end if;
 used:=used||array[h,a];
 end if;
 if exists(select from public.fixtures ff where ff.competition_id=cid and h in (ff.home_competition_team_id,ff.away_competition_team_id) and a in (ff.home_competition_team_id,ff.away_competition_team_id)) then raise exception 'Duplicate pairing';end if;
 seq:=seq+1;
 insert into public.fixtures(competition_id,home_competition_team_id,away_competition_team_id,venue_id,stage,kickoff_time,status,duration_minutes,match_format)
 values(cid,h,a,venue,cfg->>'stage',starts,'scheduled',slots,'5v5') returning * into f;
 insert into contest_private.booking values(f.id,r.id,area,(item->>'round')::int,item->>'group',seq);
 end if;
 end loop;
 if op<>'move' then
 n:=cardinality(expected);
 idx:=(n+1)/2;
 if jsonb_array_length(games)<>(case cfg->>'stage' when 'Knockout' then n/2 when 'Groups' then (idx*(idx-1)+(n-idx)*(n-idx-1))/2 else n*(n-1)/2 end) then raise exception 'Incomplete draw';end if;
 end if;
 elsif op='score' then
 select * into strict f from public.fixtures where id=(payload->>'id')::uuid and competition_id=cid;
 if not public.can_write_competition_match(cid,f.id) or not exists(select from contest_private.booking where rule_id=r.id and fixture_id=f.id) then raise exception 'Assignment required';end if;
 if cfg->>'stage'='Knockout' and (select round_no from contest_private.booking where fixture_id=f.id)<(select max(round_no) from contest_private.booking where rule_id=r.id) then raise exception 'Downstream round exists';end if;
 select id into result from public.results where fixture_id=f.id;
 select count(*) into v from contest_private.detail where result_id=result;
 if (v>0 and not manager) or v is distinct from (payload->>'version')::int then raise exception 'Stale result or manager correction required';end if;
 points:=contest_private.validate_score(cid,r.season_id,cfg,payload->'score',c.organisation_id,f.home_competition_team_id,f.away_competition_team_id);
 insert into public.results(competition_id,fixture_id,home_score,away_score,published) values(cid,f.id,points[1],points[2],false)
 on conflict(fixture_id) do update set home_score=excluded.home_score,away_score=excluded.away_score,published=false returning id into result;
 insert into contest_private.detail values(result,v+1,r.id,payload->'score'->'parts',payload->'score'->'shots',auth.uid(),now());
 update public.fixtures set status='completed',duration_minutes=slots+greatest(0,(jsonb_array_length(payload->'score'->'parts')-(cfg->>'periods')::int)*(cfg->>'overtime')::int-(cfg->>'reserve')::int) where id=f.id;
 elsif op='publish' then
 if exists(select from public.competition_teams ct join public.teams t on t.id=ct.team_id where ct.id=any(r.entrants) and t.published is not true) then raise exception 'Publish entered teams before the draw';end if;
 if c.status not in ('ACTIVE','DRAFT') then raise exception 'Only active competitions can be published';end if;
 update public.competitions set published=true,status='ACTIVE' where id=cid;
 update public.fixtures set published=true where competition_id=cid;
 update public.results set published=true where competition_id=cid;
 end if;
 if op in ('advance','generate','move','publish','revise') and exists(
 select from contest_private.booking b join public.fixtures ff on ff.id=b.fixture_id
 join public.fixtures other on other.id<>ff.id and other.status is distinct from 'cancelled'
 join contest_private.booking ob on ob.fixture_id=other.id
 join contest_private.rules rr on rr.id=ob.rule_id
 where b.rule_id=r.id and (
 (b.area_id=ob.area_id and ff.kickoff_time<other.kickoff_time+make_interval(mins=>other.duration_minutes) and other.kickoff_time<ff.kickoff_time+make_interval(mins=>ff.duration_minutes))
 or (exists(select from public.competition_teams t join public.competition_teams t2 on t.team_id=t2.team_id where t.id in (ff.home_competition_team_id,ff.away_competition_team_id) and t2.id in (other.home_competition_team_id,other.away_competition_team_id))
 and ff.kickoff_time<other.kickoff_time+make_interval(mins=>other.duration_minutes+(rr.settings->>'rest')::int) and other.kickoff_time<ff.kickoff_time+make_interval(mins=>ff.duration_minutes+(cfg->>'rest')::int))
 or (cfg->>'stage'='Knockout' and ob.rule_id=b.rule_id and ob.round_no<b.round_no and other.kickoff_time+make_interval(mins=>other.duration_minutes)>ff.kickoff_time))) then raise exception 'Court conflict or insufficient recovery';end if;
 if op in ('advance','generate','move','publish','revise') and exists(
 select from contest_private.booking b join public.fixtures ff on ff.id=b.fixture_id
 join public.fixtures other on other.venue_id=ff.venue_id and other.status is distinct from 'cancelled' and other.competition_id<>cid
 where b.rule_id=r.id and not exists(select from contest_private.booking ob where ob.fixture_id=other.id)
 and ff.kickoff_time<other.kickoff_time+make_interval(mins=>coalesce(other.duration_minutes,90))
 and other.kickoff_time<ff.kickoff_time+make_interval(mins=>ff.duration_minutes)) then raise exception 'Existing venue booking'; end if;
 -- Rules stay immutable. Rotate the optimistic token only after the write and conflict checks succeeded.
 if op in ('move','publish','advance','score') then
   update contest_private.rules set draw_token=gen_random_uuid() where id=r.id returning * into r;
 end if;
 return jsonb_build_object('drawToken',case when not spectator then r.draw_token end,'name',c.name,'manager',manager,'format',c.format,'revision',r.id,'revisionNo',r.revision,'rules',cfg,'count',cardinality(r.areas),'date',coalesce(r.origin::date,c.start_date,current_date),
 'venues',case when manager then (select jsonb_agg(jsonb_build_object('id',id,'name',name)) from public.venues where organisation_id=c.organisation_id and (competition_id is null or competition_id=cid)) end,
 'teams',(select jsonb_agg(jsonb_build_object('id',ct.id,'name',case when spectator and not t.published then 'Team' else t.name end,'override',case when not spectator or t.published then t.logo_url end,'clubName',o.name,'crest',o.logo_url,
 'members',case when not spectator and (manager or exists(select from public.fixtures ff where ff.competition_id=cid and ct.id in (ff.home_competition_team_id,ff.away_competition_team_id) and public.can_write_competition_match(cid,ff.id))) then
 (select jsonb_agg(jsonb_build_object('id',m.id,'number',m.squad_number)) from public.club_squad_members m where m.team_id=t.id and m.organisation_id=c.organisation_id and contest_private.eligible_member(cid,r.season_id,m.id)) end)
 order by array_position(r.entrants,ct.id),t.name) from public.competition_teams ct join public.teams t on t.id=ct.team_id join public.organisations o on o.id=t.organisation_id where ct.competition_id=cid and t.organisation_id=c.organisation_id and ((r.id is null and ct.status in ('registered','confirmed')) or ct.id=any(r.entrants)) ),
 'games',(select jsonb_agg(jsonb_build_object('id',ff.id,'home',ff.home_competition_team_id,'away',ff.away_competition_team_id,
 'group',b.pool,'round',b.round_no,'court',ar.label,'start',extract(epoch from ff.kickoff_time-r.origin)/60,
 'editable',not spectator and (manager or (z.id is null and public.can_write_competition_match(cid,ff.id))),
 'version',coalesce(d.version,0),'published',coalesce(z.published,ff.published),
 'score',case when d.version is not null then jsonb_build_object('parts',d.segments,'shots',case when not spectator and public.can_write_competition_match(cid,ff.id) then d.events else '[]'::jsonb end) end) order by b.sequence_no)
 from contest_private.booking b join public.fixtures ff on ff.id=b.fixture_id join contest_private.area ar on ar.id=b.area_id
 left join public.results z on z.fixture_id=ff.id and (not spectator or z.published)
 left join lateral(select * from contest_private.detail dd where dd.result_id=z.id order by dd.version desc limit 1)d on true
 where b.rule_id=r.id and (not spectator or ff.published) and (manager or spectator or public.can_write_competition_match(cid,ff.id))));
end $$;
revoke all on function public.contest_workspace(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.contest_workspace(uuid,text,jsonb) to anon,authenticated;
commit;

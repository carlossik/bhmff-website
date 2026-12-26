\set ON_ERROR_STOP on
do $$ begin if current_database()<>'thq_sport_phase2' then raise exception 'Disposable database only';end if;end $$;
begin;
-- Current Auth inserts the profile automatically. Set only the synthetic roles below.
set local request.jwt.claim.role='service_role';
insert into auth.users(id,email) select md5('user'||i)::uuid,'user'||i||'@example.test' from generate_series(1,3)i;
insert into public.profiles(id,active,role) select md5('user'||i)::uuid,true,case when i=3 then 'match_official' else 'competition_manager' end from generate_series(1,3)i
on conflict (id) do update set active=excluded.active, role=excluded.role;
insert into public.organisations(id,name,slug) select case when i=1 then 'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid else md5('org2')::uuid end,'Riverside '||i,'riverside-'||i from generate_series(1,2)i;
insert into public.organisation_memberships(organisation_id,user_id,role,active) select case when i=2 then md5('org2')::uuid else 'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid end,md5('user'||i)::uuid,case when i=3 then 'match_official' else 'competition_manager' end,true from generate_series(1,3)i;
update public.organisations set organisation_type='club' where id='c9dfebb2-b512-4f51-a635-68c1038f8a88';
update contest_private.basketball_pilot set enabled=true;
select set_config('request.jwt.claim.sub',md5('user1')::uuid::text,true);
insert into public.sports(id,name,slug) values(md5('sport')::uuid,'Basketball','basketball');
insert into public.venues(id,organisation_id,name) values(md5('venue')::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,'Riverside Arena');
insert into public.competitions(id,organisation_id,sport_id,name,slug,format,published,start_date)
select md5('cup'||i)::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('sport')::uuid,case i when 1 then 'Riverside Cup' else 'Winter Knockout' end,'cup-'||i,case i when 1 then 'LEAGUE' else 'KNOCKOUT' end,true,'2027-01-09'::date+i from generate_series(1,2)i;
update public.competitions set season='2027';
insert into public.teams(id,name,organisation_id,published) select md5('team'||i)::uuid,(array['North Hawks','City Vipers','East Bears','West Lions','Vale Storm'])[i],'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,true from generate_series(1,5)i;
insert into public.competition_teams(id,competition_id,team_id,status) select md5('ct'||j||i)::uuid,md5('cup'||j)::uuid,md5('team'||i)::uuid,'confirmed' from generate_series(1,2)j cross join generate_series(1,5)i where i<=3+j;
insert into public.competition_team_official_assignments(organisation_id,competition_id,user_id,competition_team_id) values('c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('cup1')::uuid,md5('user3')::uuid,md5('ct11')::uuid);
insert into public.club_seasons(id,organisation_id,name,season_label) values(md5('season')::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,'Winter','2027');
insert into public.club_players(id,organisation_id,first_name,last_name) select md5('player'||i)::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,'Private','Member'||i from generate_series(1,5)i;
insert into public.club_team_seasons(organisation_id,season_id,team_id) select 'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('season')::uuid,md5('team'||i)::uuid from generate_series(1,5)i;
insert into public.club_squad_members(id,organisation_id,team_id,season_id,player_id,registration_status,squad_number)
select md5('member'||i)::uuid,'c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('team'||i)::uuid,md5('season')::uuid,md5('player'||i)::uuid,'registered',i from generate_series(1,5)i;
commit;
-- Run only in a fresh schema-only disposable clone, after 060.
\set ON_ERROR_STOP on
begin;
do $$ begin if current_database()<>'thq_sport_phase2' then raise exception 'Disposable database only';end if;end $$;
set local request.jwt.claim.role='service_role';
update public.organisations set public_site_enabled=true where id='c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid;
set local request.jwt.claim.role='authenticated';
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('user1')::uuid::text,true);
do $$
declare cid uuid:=md5('cup1')::uuid;d jsonb;g jsonb;rev uuid; args jsonb;
begin
 d:=public.contest_workspace(cid);
 if d->>'revision' is null then
 d:=public.contest_workspace(cid,'generate',jsonb_build_object('rules','{"sport":"basketball","stage":"League","periods":4,"minutes":10,"reserve":10,"rest":20,"overtime":5,"buffer":15,"win":2,"loss":1,"draw":0,"ties":["difference","scored"],"detailed":false,"allowDraw":false}'::jsonb,'venue',md5('venue')::uuid,'count',2,'entries',(select jsonb_agg(md5('ct1'||i)::uuid order by i) from generate_series(1,4)i),'games',
 (select jsonb_agg(jsonb_build_object('home',md5('ct1'||x)::uuid,'away',md5('ct1'||y)::uuid,'group','League','round',rd,'court',ar,'start',540+85*(rd-1))) from (values(1,2,1,1),(3,4,1,2),(1,3,2,1),(2,4,2,2),(1,4,3,1),(2,3,3,2)) t(x,y,rd,ar))));
 end if;
 rev:=(d->>'revision')::uuid;
 select value into strict g from jsonb_array_elements(d->'games') where value->>'home'=md5('ct11')::uuid::text or value->>'away'=md5('ct11')::uuid::text limit 1;
 perform set_config('request.jwt.claim.sub',md5('user3')::uuid::text,true);
 args:=jsonb_build_object('id',g->>'id','version',0,'drawToken',d->>'drawToken','revision',rev,'score','{"parts":[[2,2],[4,3],[1,1],[1,2],[3,0]],"shots":[]}'::jsonb);
 d:=public.contest_workspace(cid,'score',args);
 if jsonb_array_length(d->'games')<>3 then raise exception 'Official assignment scope';end if;
 begin
 perform public.contest_workspace(cid,'score',jsonb_set(jsonb_set(args,'{drawToken}',d->'drawToken'),'{version}','1'));
 raise exception 'Official corrected final';
 exception when others then if sqlerrm<>'Stale result or manager correction required' then raise;end if;end;
 begin
 perform public.contest_workspace(cid,'publish',args);
 raise exception 'Official published';
 exception when others then if sqlerrm<>'Access denied' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',md5('user1')::uuid::text,true);
end $$;
do $$
declare
 cid uuid:=md5('cup2')::uuid; d jsonb; rev uuid; k int; g jsonb; saved uuid;
 cfg jsonb:='{"sport":"basketball","stage":"Knockout","periods":4,"minutes":8,"reserve":5,"rest":10,"overtime":3,"buffer":8,"win":2,"loss":1,"draw":0,"ties":["difference"],"detailed":true,"allowDraw":false}';
 first_game jsonb:=jsonb_build_object('home',md5('ct24')::uuid,'away',md5('ct25')::uuid,'group','Knockout','round',1,'court',1,'start',540);
 score jsonb:='{"parts":[[0,0],[0,0],[0,0],[0,0],[3,0]],"shots":[{"side":0,"value":3,"period":4}]}';
begin
 insert into public.competitions(organisation_id,sport_id,slug,name,format) values('c9dfebb2-b512-4f51-a635-68c1038f8a88'::uuid,md5('sport')::uuid,'create-check','Creation test','LEAGUE') returning id into saved;
 if not exists(select from public.competitions where id=saved) then raise exception 'Creation failed'; end if;
 d:=public.contest_workspace(cid,'generate',jsonb_build_object('rules',cfg,'venue',md5('venue')::uuid,'count',2,'entries',(select jsonb_agg(md5('ct2'||i)::uuid order by i) from generate_series(1,5)i),'games',jsonb_build_array(first_game)));
 rev:=(d->>'revision')::uuid; saved:=(d#>>'{games,0,id}')::uuid;
 if saved is null then raise exception 'Missing first round';end if;
 d:=public.contest_workspace(cid,'revise',jsonb_build_object('drawToken',d->>'drawToken','revision',rev,'rules',jsonb_set(cfg,'{minutes}','7')));
 if d->>'revisionNo' is distinct from '2' or (d#>>'{games,0,id}')::uuid<>saved then raise exception 'Revision lost fixture';end if;
 rev:=(d->>'revision')::uuid;
 score:=jsonb_set(score,'{shots,0,player}',to_jsonb(md5('member4')::uuid));
 begin
 perform public.contest_workspace(cid,'score',jsonb_build_object('id',saved,'version',0,'drawToken',d->>'drawToken','revision',rev,'score',jsonb_set(score,'{shots,0,player}',to_jsonb(md5('member5')::uuid))));
 raise exception 'Wrong roster accepted';
 exception when others then if sqlerrm<>'Invalid shot or roster member' then raise;end if;end;
 for k in 0..1 loop
 if k=1 then score:=jsonb_set(jsonb_set(score,'{parts,4,0}','2'),'{shots,0,value}','2');end if;
 d:=public.contest_workspace(cid,'score',jsonb_build_object('id',saved,'version',k,'drawToken',d->>'drawToken','revision',rev,'score',score));
 end loop;
 begin
 perform public.contest_workspace(cid,'revise',jsonb_build_object('drawToken',d->>'drawToken','revision',rev,'rules',cfg));
 raise exception 'Historical rules changed';
 exception when others then if sqlerrm<>'Revision frozen or stale' then raise;end if;end;
 if d#>>'{games,0,version}' is distinct from '2' then raise exception 'Missing correction';end if;
 d:=public.contest_workspace(cid,'advance',jsonb_build_object('drawToken',d->>'drawToken','revision',rev,'games',jsonb_build_array(
 jsonb_build_object('home',md5('ct21')::uuid,'away',md5('ct22')::uuid,'group','Knockout','round',2,'court',1,'start',600),
 jsonb_build_object('home',md5('ct23')::uuid,'away',md5('ct24')::uuid,'group','Knockout','round',2,'court',2,'start',600))));
 if jsonb_array_length(d->'games')<>3 or (d#>>'{games,0,id}')::uuid<>saved then raise exception 'Bye progression';end if;
 begin
 perform public.contest_workspace(cid,'move',jsonb_build_object('drawToken',d->>'drawToken','revision',rev,'games',jsonb_build_array(jsonb_build_object('id',d#>>'{games,2,id}','start',600,'court',1))));
 raise exception 'Court overlap accepted';
 exception when others then if sqlerrm<>'Court conflict or insufficient recovery' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',md5('user2')::uuid::text,true);
 begin
 perform public.contest_workspace(cid,'publish',jsonb_build_object('drawToken',d->>'drawToken','revision',rev));
 raise exception 'Cross-tenant publish accepted';
 exception when others then if sqlerrm<>'Access denied' then raise;end if;end;
 update public.results set home_score=999 where fixture_id=saved;
 if found then raise exception 'Direct update accepted';end if;
 perform set_config('request.jwt.claim.sub',md5('user1')::uuid::text,true);
 begin
 perform public.contest_workspace(cid,'public');
 raise exception 'Unpublished draw exposed';
 exception when others then if sqlerrm<>'Not published' then raise;end if; end;
 perform public.contest_workspace(cid,'publish',jsonb_build_object('drawToken',d->>'drawToken','revision',rev));
end $$;
reset role;
do $$ begin
if (select count(*) from contest_private.detail d join public.results z on z.id=d.result_id where z.competition_id=md5('cup2')::uuid and d.actor=md5('user1')::uuid)<>2 then raise exception 'Audit failure';end if;
end $$;
set local request.jwt.claim.role='anon';
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ declare d jsonb;begin
d:=public.contest_workspace(md5('cup2')::uuid,'public');
if d#>>'{games,0,score,parts,4,0}' is distinct from '2' or d::text like '%'||md5('member4')::uuid||'%' or d#>'{games,0,score,shots}' is distinct from '[]'::jsonb then raise exception 'Public privacy';end if;
begin
 perform public.contest_workspace(md5('cup2')::uuid,'read');
 raise exception 'Anon admin read';
exception when others then if sqlerrm<>'Access denied' then raise;end if;end;
end $$;
rollback;

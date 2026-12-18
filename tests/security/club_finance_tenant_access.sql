begin;
insert into auth.users(id,email)
select ('fa000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid, 'finance-scope-' || i || '@example.invalid'
from generate_series(1,7) as i;
insert into public.profiles(id,email,role,active)
select id,email,'match_official',true from auth.users where email like 'finance-scope-%@example.invalid'
on conflict(id) do update set active=true;
insert into public.organisations(id,name,slug,status,organisation_type) values
 ('fa000000-0000-4000-8000-000000000101','Finance test club A','finance-scope-a','active','club'),
 ('fa000000-0000-4000-8000-000000000102','Finance test club B','finance-scope-b','active','club');
insert into public.teams(id,organisation_id,name) values
 ('fa000000-0000-4000-8000-000000000201','fa000000-0000-4000-8000-000000000101','Finance Team A'),
 ('fa000000-0000-4000-8000-000000000202','fa000000-0000-4000-8000-000000000101','Finance Team B');
insert into public.organisation_memberships(organisation_id,user_id,role,active) values
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000001','super_admin',true),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000002','match_official',true),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000003','match_official',true),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000004','match_official',true),
 ('fa000000-0000-4000-8000-000000000102','fa000000-0000-4000-8000-000000000005','super_admin',true),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000007','match_official',false);
insert into public.club_finance_access(organisation_id,user_id,role,team_id) values
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000002','treasurer',null),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000003','finance_admin',null),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000004','team_manager','fa000000-0000-4000-8000-000000000201'),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000007','treasurer',null);
insert into public.platform_admins(user_id,active) values ('fa000000-0000-4000-8000-000000000006',true);
insert into public.support_cases(organisation_id, requester, title, priority, reason, state, expires_at)
values ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000006','Support fixture','normal','Finance must remain out of scope','active',now()+interval '5 minutes'),
       ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000006','Expired support fixture','normal','Finance must remain out of scope','expired',now()-interval '1 minute');

insert into public.club_seasons(id,organisation_id,name,season_label) values
 ('fa000000-0000-4000-8000-000000000301','fa000000-0000-4000-8000-000000000101','Fixture season','Finance scope');
insert into public.club_team_seasons(organisation_id,season_id,team_id) values
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000301','fa000000-0000-4000-8000-000000000201');
insert into public.club_players(id,organisation_id,first_name,last_name) values
 ('fa000000-0000-4000-8000-000000000302','fa000000-0000-4000-8000-000000000101','Synthetic','Finance');
insert into public.club_player_charges(id,organisation_id,season_id,team_id,player_id,charge_type,amount_due) values
 ('fa000000-0000-4000-8000-000000000401','fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000301','fa000000-0000-4000-8000-000000000201','fa000000-0000-4000-8000-000000000302','custom',10);
grant select,delete on public.club_player_charges to authenticated;
grant select,insert on public.club_finance_access to authenticated;
set local role authenticated;
do $$
declare
  club_a uuid := 'fa000000-0000-4000-8000-000000000101';
  club_b uuid := 'fa000000-0000-4000-8000-000000000102';
  team_a uuid := 'fa000000-0000-4000-8000-000000000201';
  team_b uuid := 'fa000000-0000-4000-8000-000000000202';
  n integer;
  actor uuid;
begin
  for n in 1..7 loop
    actor := ('fa000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    if public.club_finance_has_full_access(club_a) is distinct from (n between 1 and 3)
       or public.club_finance_has_full_access(club_b) is distinct from (n = 5)
       or public.club_finance_has_team_access(club_a,team_a) is distinct from (n between 1 and 4)
       or public.club_finance_has_team_access(club_a,team_b) is distinct from (n between 1 and 3) then
      raise exception 'Unexpected Finance scope for synthetic case %',n;
    end if;
    if exists(select 1 from public.club_player_charges where organisation_id=club_a) is distinct from (n between 1 and 4) then
      raise exception 'Unexpected direct charge access: %',n;
    end if;
    if n in (4,5,6,7) then
      delete from public.club_player_charges where organisation_id=club_a;
      if found then raise exception 'Insufficient role deleted a charge: %',n; end if;
    end if;
    if n in (5,6,7) and exists(select 1 from public.club_finance_access where organisation_id=club_a) then
      raise exception 'Unrelated, platform/support, or revoked membership saw Finance grants: %',n;
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000006',true);
  begin
    insert into public.club_finance_access(organisation_id,user_id,role)
      values (club_a,'fa000000-0000-4000-8000-000000000006','treasurer');
    raise exception 'Platform-only support account granted itself Finance access';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;

-- Run in one rollback-only transaction after migration 118 on synthetic Academy.
do $test$
declare
    scope public.club_registration_links%rowtype;
    season uuid;
    staff uuid;
    issued record;
    repeat_link record;
    legacy record;
    invite record;
    expiry timestamptz;
begin
    select l.* into strict scope from public.club_registration_links l
    join public.club_registration_pilot p on p.organisation_id=l.organisation_id and p.enabled
    join public.organisations o on o.id=p.organisation_id and o.name like 'Synthetic %'
    where l.registration_mode='youth' limit 1;
    select m.user_id into strict staff from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=scope.organisation_id and m.active and m.role='super_admin' limit 1;
    insert into public.club_seasons(organisation_id,name,season_label,end_date)
        values(scope.organisation_id,'Synthetic reuse season',gen_random_uuid()::text,current_date+110) returning id into season;
    insert into public.club_team_seasons(organisation_id,team_id,season_id)
        values(scope.organisation_id,scope.team_id,season);
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    -- A hash-only link stays valid and can be adopted only with the original.
    select * into strict legacy from public.issue_club_registration_with_eligibility(scope.organisation_id,scope.team_id,
        season,scope.declaration_id,now()+interval '7 days',null,false,'youth',null,null,null);
    select * into strict repeat_link from public.get_or_create_reusable_registration_link(scope.organisation_id,scope.team_id,season,'youth');
    if repeat_link.link_id<>legacy.link_id or repeat_link.secret is not null then
        raise exception 'Legacy link was replaced or a hash-only token was disclosed';
    end if;
    begin
        perform public.read_reusable_registration_link(scope.organisation_id,legacy.link_id,repeat('0',64));
        raise exception 'Wrong token adopted';
    exception when invalid_parameter_value then null;
    end;
    select * into strict repeat_link from public.read_reusable_registration_link(scope.organisation_id,legacy.link_id,legacy.secret);
    if repeat_link.secret is distinct from legacy.secret then raise exception 'Adoption changed the capability'; end if;
    perform public.revoke_club_registration_link(scope.organisation_id,legacy.link_id);
    begin
        perform public.read_reusable_registration_link(scope.organisation_id,legacy.link_id);
        raise exception 'Revoked capability was disclosed';
    exception when insufficient_privilege then null;
    end;
    begin
        update public.club_registration_links set revoked_at=null where id=legacy.link_id;
        raise exception 'Revoked capability was reactivated';
    exception when invalid_parameter_value then null;
    end;
    select * into strict issued from public.get_or_create_reusable_registration_link(scope.organisation_id,scope.team_id,season,'youth');
    select * into strict repeat_link from public.get_or_create_reusable_registration_link(scope.organisation_id,scope.team_id,season,'youth');
    select l.expires_at into expiry from public.club_registration_links l where id=issued.link_id;
    if issued.link_id<>repeat_link.link_id or issued.secret is null or issued.secret<>repeat_link.secret
       or expiry is distinct from ((current_date+111)::timestamp at time zone 'Europe/London') then
        raise exception 'Season link did not retain its original token and expiry';
    end if;
    begin
        perform public.issue_club_registration_with_eligibility(scope.organisation_id,scope.team_id,season,
            scope.declaration_id,now()+interval '7 days',null,false,'youth',null,null,null);
        raise exception 'A duplicate reusable link was issued';
    exception when unique_violation then null;
    end;
    select * into strict invite from public.issue_club_registration_with_eligibility(scope.organisation_id,scope.team_id,season,
        scope.declaration_id,now()+interval '7 days','invite@example.invalid',false,'youth',null,null,null);
    if invite.link_id=issued.link_id then raise exception 'Individual invitations were conflated with season links'; end if;
    begin
        perform public.read_reusable_registration_link(gen_random_uuid(),issued.link_id);
        raise exception 'Cross-tenant token read succeeded';
    exception when insufficient_privilege then null;
    end;
    if has_function_privilege('anon','public.read_reusable_registration_link(uuid,uuid,text)','execute')
       or has_table_privilege('authenticated','public.club_registration_reusable_tokens','select') then
       raise exception 'Anonymous RPC or direct capability access allowed';
    end if;
end
$test$;

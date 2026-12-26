-- Run against the disposable Academy registration database with the signature migration installed.
begin;
do $check$
declare
    scope public.club_registration_links%rowtype;
    staff uuid;
    applicant record;
    issued record;
    receipt uuid;
    request_id uuid := gen_random_uuid();
    proof jsonb := '{"method":"upload","png":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jlycAAAAASUVORK5CYII="}';
begin
    select l.* into strict scope from public.club_registration_links l
    join public.club_registration_pilot p on p.organisation_id=l.organisation_id and p.enabled
    order by l.created_at desc limit 1;
    select m.user_id into strict staff from public.organisation_memberships m
    join public.profiles p on p.id=m.user_id and p.active
    where m.organisation_id=scope.organisation_id and m.active and m.role='super_admin' limit 1;
    select id,email into strict applicant from auth.users
    where email like '%@example.invalid' and email_confirmed_at is not null and id<>staff limit 1;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    select * into strict issued from public.issue_club_registration_link(
        scope.organisation_id,scope.team_id,scope.season_id,scope.declaration_id,now()+interval '1 hour',
        applicant.email,false);
    perform set_config('request.jwt.claim.sub',applicant.id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',applicant.id,'role','authenticated','email',applicant.email)::text,true);
    receipt:=public.submit_individual_registration_with_signature_image(
        'prefer_not_to_say',issued.secret,request_id,scope.declaration_id,
        'Synthetic','Signature '||left(request_id::text,8),(current_date-interval '13 years')::date,
        'Synthetic Applicant',applicant.email,'+447400123451','parent','Synthetic Applicant',
        true,false,false,false,'none',null,proof);
    if public.read_registration_signature_image(scope.organisation_id,receipt) is not null then
        raise exception 'Applicant could read staff-only signature evidence';
    end if;
    perform set_config('request.jwt.claim.sub',staff::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated')::text,true);
    if public.read_registration_signature_image(scope.organisation_id,receipt)->>'method' is distinct from 'upload'
       or public.read_registration_signature_image(gen_random_uuid(),receipt) is not null
       or not exists(select from public.club_registration_signature_images i
         where i.submission_id=receipt and i.declaration_id=scope.declaration_id and i.signatory_user_id=applicant.id)
       or has_table_privilege('authenticated','public.club_registration_signature_images','SELECT') then
        raise exception 'Signature scope, declaration binding or signatory binding failed';
    end if;
end
$check$;
rollback;

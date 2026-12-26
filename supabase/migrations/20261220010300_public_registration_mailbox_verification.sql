begin;

create table public.club_registration_draft_email_challenges (
    id uuid primary key default gen_random_uuid(),
    link_id uuid not null references public.club_registration_links(id),
    request_id uuid not null,
    destination text not null,
    secret_hash bytea not null,
    issued_at timestamptz not null default now(),
    expires_at timestamptz not null,
    verified_at timestamptz,
    superseded_at timestamptz,
    submitted_at timestamptz
);
alter table public.club_registration_draft_email_challenges enable row level security;
revoke all on public.club_registration_draft_email_challenges from public,anon,authenticated,service_role;
create index registration_draft_email_destination on public.club_registration_draft_email_challenges(destination,issued_at desc);
create index registration_draft_email_request on public.club_registration_draft_email_challenges(link_id,request_id,issued_at desc);

-- The sender service passes only a destination explicitly allowed by its pilot configuration.
create function public.issue_registration_mailbox_code(p_secret text,p_request uuid,p_submission uuid,p_email text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    link uuid;
    submission_request uuid;
    destination_email text := lower(btrim(p_email));
    code text;
    challenge uuid;
    deadline timestamptz := now()+interval '30 minutes';
    issued bigint;
    latest timestamptz;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or destination_email is null
        or length(destination_email)>254 or destination_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
        or (p_request is null and p_submission is null) then return null; end if;
    select l.id into link from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.expires_at>now() and l.revoked_at is null
      and l.invite_email is null and (l.used_at is null or (p_submission is not null and l.corrects_submission_id is not null))
      and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id);
    if not found then return null; end if;
    if p_submission is not null then
        select r.request_id into submission_request from public.club_registration_submissions r
        where r.id=p_submission and r.link_id=link and r.applicant_email=destination_email
          and (p_request is null or p_request=r.request_id) and r.guardian_user_id is null
          and r.review_state is null and r.public_email_verified_at is null
        for update;
        if not found then return null; end if;
    elsif exists(select from public.club_registration_submissions r where r.link_id=link and r.request_id=p_request) then
        return null;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-email:'||destination_email,0));
    select count(*),max(created) into issued,latest from (
        select issued_at as created from public.club_registration_draft_email_challenges c
          where c.destination=destination_email and c.issued_at>now()-interval '1 day'
        union all
        select issued_at from public.club_registration_email_challenges c
          where c.destination=destination_email and c.issued_at>now()-interval '1 day'
    ) attempts;
    if issued>=5 or latest>now()-interval '2 minutes' then return null; end if;
    if p_submission is not null then
        return public.issue_public_registration_email_challenge(p_secret,submission_request,p_submission);
    end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-email-draft:'||link::text||':'||p_request::text,0));
    if (select count(*) from public.club_registration_draft_email_challenges c
        where c.link_id=link and c.request_id=p_request and c.issued_at>now()-interval '1 day')>=5 then return null; end if;
    update public.club_registration_draft_email_challenges c set superseded_at=now()
        where c.link_id=link and c.request_id=p_request and c.superseded_at is null;
    code:=encode(extensions.gen_random_bytes(24),'hex');
    insert into public.club_registration_draft_email_challenges(link_id,request_id,destination,secret_hash,expires_at)
        values(link,p_request,destination_email,extensions.digest(code,'sha256'),deadline)
        returning id into challenge;
    return jsonb_build_object('id',challenge,'code',code,'destination',destination_email);
end;
$$;
revoke all on function public.issue_registration_mailbox_code(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.issue_registration_mailbox_code(text,uuid,uuid,text) to service_role;

create function public.confirm_registration_mailbox_code(p_secret text,p_request uuid,p_submission uuid,p_email text,p_code text)
returns boolean language plpgsql security definer set search_path='' as $$
declare link uuid; submission_request uuid; matched uuid;
begin
    if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_code is null
        or lower(btrim(p_code)) !~ '^[a-f0-9]{48}$' then return false; end if;
    select l.id into link from public.club_registration_links l
    where l.token_hash=extensions.digest(p_secret,'sha256') and l.expires_at>now() and l.revoked_at is null
      and l.invite_email is null and (l.used_at is null or (p_submission is not null and l.corrects_submission_id is not null)) and public.club_registration_pilot_enabled(l.organisation_id)
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id);
    if not found then return false; end if;
    if p_submission is not null then
        select r.request_id into submission_request from public.club_registration_submissions r
        where r.id=p_submission and r.link_id=link and r.applicant_email=lower(btrim(p_email))
          and (p_request is null or p_request=r.request_id);
        if not found then return false; end if;
        return public.verify_public_registration_email(p_secret,submission_request,p_submission,p_code);
    end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-email-draft:'||link::text||':'||p_request::text,0));
    if exists(select from public.club_registration_submissions r where r.link_id=link and r.request_id=p_request) then return false; end if;
    update public.club_registration_draft_email_challenges c set verified_at=now()
    where c.link_id=link and c.request_id=p_request and c.destination=lower(btrim(p_email))
      and c.secret_hash=extensions.digest(lower(btrim(p_code)),'sha256') and c.expires_at>now()
      and c.superseded_at is null and c.verified_at is null and c.submitted_at is null
    returning c.id into matched;
    return matched is not null;
end;
$$;
revoke all on function public.confirm_registration_mailbox_code(text,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.confirm_registration_mailbox_code(text,uuid,uuid,text,text) to anon,authenticated;

-- All existing public submission RPCs pass through this table. Only a server-confirmed
-- challenge bound to the exact link, request and address can attach verification.
create function public.attach_registration_mailbox_verification()
returns trigger language plpgsql security definer set search_path='' as $$
declare confirmed timestamptz;
begin
    if new.guardian_user_id is not null or new.applicant_email is null or new.request_id is null then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-email-draft:'||new.link_id::text||':'||new.request_id::text,0));
    update public.club_registration_draft_email_challenges c set submitted_at=now()
    where c.link_id=new.link_id and c.request_id=new.request_id and c.destination=lower(btrim(new.applicant_email))
      and c.verified_at is not null and c.verified_at>now()-interval '1 hour'
      and c.superseded_at is null and c.submitted_at is null
    returning c.verified_at into confirmed;
    if confirmed is not null then new.public_email_verified_at:=confirmed; end if;
    return new;
end;
$$;
revoke all on function public.attach_registration_mailbox_verification() from public,anon,authenticated,service_role;
create trigger attach_registration_mailbox_verification before insert on public.club_registration_submissions
for each row execute function public.attach_registration_mailbox_verification();

create function public.registration_receipt_mailbox_verified(p_secret text,p_request uuid,p_submission uuid,p_email text)
returns boolean language sql stable security definer set search_path='' as $$
    select exists(select from public.club_registration_submissions r
        join public.club_registration_links l on l.id=r.link_id
        where r.id=p_submission and r.request_id=p_request and r.applicant_email=lower(btrim(p_email))
          and r.public_email_verified_at is not null and l.token_hash=extensions.digest(p_secret,'sha256')
          and l.revoked_at is null and l.expires_at>now() and public.club_registration_pilot_enabled(l.organisation_id)
          and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id));
$$;
revoke all on function public.registration_receipt_mailbox_verified(text,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.registration_receipt_mailbox_verified(text,uuid,uuid,text) to anon,authenticated;

notify pgrst,'reload schema';
commit;

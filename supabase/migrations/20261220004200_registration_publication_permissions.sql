begin;
create table public.club_registration_publication_subjects (
    submission_id uuid not null references public.club_registration_submissions(id),
    content_kind text not null check(content_kind in ('articles','media')),
    content_id uuid not null,
    permission text not null check(permission in ('website','social','highlights','livestream','promotion')),
    recorded_by uuid not null,
    recorded_at timestamptz not null default now(),
    primary key(submission_id,content_kind,content_id,permission)
);
alter table public.club_registration_publication_subjects enable row level security;
revoke all on public.club_registration_publication_subjects from public,anon,authenticated,service_role;

create function public.registration_publication_permitted(p_submission uuid,p_permission text)
returns boolean language sql stable security definer set search_path='' as $$
    select exists (
        select from public.club_registration_submissions r
        where r.id=p_submission and r.approved_at is not null
          and r.public_intake_details->'media'->p_permission='true'::jsonb
          and not exists(select from public.club_registration_media_withdrawals w
              where w.submission_id=r.id and w.permission=p_permission)
    )
$$;
revoke all on function public.registration_publication_permitted(uuid,text) from public,anon,authenticated,service_role;

create function public.guard_registration_publication()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.status in ('published','scheduled') and exists (
        select from public.club_registration_publication_subjects s
        join public.club_registration_submissions r on r.id=s.submission_id
        join public.club_registration_links l on l.id=r.link_id
        where s.content_kind=tg_table_name and s.content_id=new.id
          and (new.organisation_id is distinct from l.organisation_id
               or not public.registration_publication_permitted(s.submission_id,s.permission))
    ) then raise exception 'One or more linked players lack permission for this publication.' using errcode='42501'; end if;
    return new;
end;
$$;
revoke all on function public.guard_registration_publication() from public,anon,authenticated,service_role;
create trigger guard_registration_article before insert or update on public.articles
for each row execute function public.guard_registration_publication();
create trigger guard_registration_media before insert or update on public.media
for each row execute function public.guard_registration_publication();

create function public.unpublish_registration_subjects()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('registration-publication:'||new.submission_id::text,0));
    update public.articles a set status='draft'
    where a.status in ('published','scheduled') and exists(select from public.club_registration_publication_subjects s
      where s.submission_id=new.submission_id and s.permission=new.permission and s.content_kind='articles' and s.content_id=a.id);
    update public.media m set status='draft'
    where m.status in ('published','scheduled') and exists(select from public.club_registration_publication_subjects s
      where s.submission_id=new.submission_id and s.permission=new.permission and s.content_kind='media' and s.content_id=m.id);
    return new;
end;
$$;
revoke all on function public.unpublish_registration_subjects() from public,anon,authenticated,service_role;
create trigger unpublish_registration_subjects after insert on public.club_registration_media_withdrawals
for each row execute function public.unpublish_registration_subjects();

create function public.link_registration_publication(p_org uuid,p_submission uuid,p_kind text,p_content uuid,p_permission text)
returns void language plpgsql security definer set search_path='' as $$
declare content_org uuid;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true)
       or not exists(select from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
           where r.id=p_submission and r.approved_at is not null and l.organisation_id=p_org
             and public.calendar_can_manage(p_org,l.team_id))
    then raise exception 'An authorised approved registration is required.' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended('registration-publication:'||p_submission::text,0));
    case p_kind
        when 'articles' then select organisation_id into content_org from public.articles where id=p_content for update;
        when 'media' then select organisation_id into content_org from public.media where id=p_content for update;
        else raise exception 'Choose an article or media item.' using errcode='22023';
    end case;
    if content_org is distinct from p_org then raise exception 'Choose content belonging to your club.' using errcode='42501'; end if;
    insert into public.club_registration_publication_subjects(submission_id,content_kind,content_id,permission,recorded_by)
    values(p_submission,p_kind,p_content,p_permission,auth.uid()) on conflict do nothing;
    if not public.registration_publication_permitted(p_submission,p_permission) then
        if p_kind='articles' then update public.articles set status='draft' where id=p_content and status in ('published','scheduled');
        else update public.media set status='draft' where id=p_content and status in ('published','scheduled'); end if;
    end if;
end;
$$;
revoke all on function public.link_registration_publication(uuid,uuid,text,uuid,text) from public,anon,service_role;
grant execute on function public.link_registration_publication(uuid,uuid,text,uuid,text) to authenticated;
commit;

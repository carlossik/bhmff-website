-- Run only inside a disposable database transaction after managed email migrations.
do $mailbox_test$
declare
    club uuid;
    admin uuid;
    route uuid;
    sender constant text := 'recovery-fixture@example.invalid';
    domain constant text := 'synthetic.tournamenthq.co.uk';
    provider_id uuid := gen_random_uuid();
    thread uuid;
begin
    if exists(select 1 from public.club_email_mailboxes where enabled) then
        raise exception 'Recovery fixture expects all mailboxes to default off';
    end if;
    select o.id,m.user_id into strict club,admin
      from public.organisations o join public.organisation_memberships m on m.organisation_id=o.id
      join public.profiles p on p.id=m.user_id and p.active
      where o.organisation_type='club' and o.status='active' and m.active and m.role='super_admin'
      order by o.id,m.user_id limit 1;
    select address_key into strict route from public.club_email_mailboxes where organisation_id=club;
    if public.ingest_club_email(provider_id,route,domain,false,sender,'Test','Synthetic body',now(),null,'{}',0)
       is distinct from 'filtered_recipient' then raise exception 'Disabled mailbox accepted inbound mail'; end if;
    update public.club_email_mailboxes set enabled=true,receiving_domain=domain where organisation_id=club;
    if public.ingest_club_email(provider_id,route,domain,false,sender,'Test','Synthetic body',now(),null,'{}',0)
       is distinct from 'ingested' then raise exception 'Synthetic inbound ingestion failed'; end if;
    if public.ingest_club_email(provider_id,route,domain,false,sender,'Test','Synthetic body',now(),null,'{}',0)
       is distinct from 'duplicate' then raise exception 'Provider deduplication failed'; end if;
    perform set_config('request.jwt.claim.sub',admin::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',admin,'role','authenticated')::text,true);
    select thread_id into strict thread from public.list_club_inbound_email(club,false) where id=provider_id and body_text='Synthetic body';
    perform public.update_club_email_thread(club,thread,'archive');
    if not exists(select 1 from public.list_club_inbound_email(club,true) where id=provider_id)
       or exists(select 1 from public.list_club_inbound_email(club,false) where id=provider_id)
    then raise exception 'Archive scope failed'; end if;
    perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
    begin
        perform public.list_club_inbound_email(club,true);
        raise exception 'Unrelated caller read the managed club archive';
    exception when insufficient_privilege then null;
    end;
end
$mailbox_test$;

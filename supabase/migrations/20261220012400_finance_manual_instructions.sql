begin;

-- Manual instructions are not verified routes, proof of payment or a settlement API.
create table public.club_manual_methods (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id),
    kind text not null check(kind in ('link','bank','cash')),
    details jsonb not null,
    enabled boolean not null,
    revision integer not null default 1,
    updated_at timestamptz not null default now()
);
create unique index club_manual_singletons on public.club_manual_methods(organisation_id,kind) where kind <> 'link';
alter table public.club_manual_methods enable row level security;
revoke all on public.club_manual_methods from public,anon,authenticated,service_role;

create function public.finance_manual_methods(p_org uuid,p_action text default 'list',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    k text := p_data->>'kind';
    details_in jsonb := p_data->'details';
    u text := details_in->>'url';
    host text := split_part(u,'/',3);
    item public.club_manual_methods%rowtype;
    clean jsonb;
begin
    if public.club_finance_has_full_access(p_org) is not true then raise insufficient_privilege; end if;
    if p_action='save' then
        if k='link' then
            if u is null or length(u)>2048 or u !~ '^https://([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}(/[!-~]*)?$'
                or length(host)>253 or lower(host) ~ '(^|\.)xn--|\.(localhost|local|internal|invalid|test)$'
                or u ~ '[\\<>"{}]' or u ~* '%(0a|0d|00)|%($|[^0-9a-f]|[0-9a-f]($|[^0-9a-f]))'
                or length(trim(coalesce(details_in->>'provider',''))) not between 1 and 60
                or length(trim(coalesce(details_in->>'label',''))) not between 1 and 80 then
                raise exception 'Invalid public payment link or label';
            end if;
            clean := jsonb_build_object('url',u,'provider',trim(details_in->>'provider'),'label',trim(details_in->>'label'));
        elsif k in ('bank','cash') then
            if length(trim(coalesce(details_in->>'instructions',''))) not between 1 and 300 then
                raise exception 'Payment instructions required';
            end if;
            clean := jsonb_build_object('instructions',trim(details_in->>'instructions'));
            if k='bank' then
                if length(trim(coalesce(details_in->>'holder',''))) not between 1 and 100
                   or coalesce(details_in->>'currency','') !~ '^[A-Z]{3}$'
                   or public.club_currency_scale(details_in->>'currency') is null then raise exception 'Invalid transfer details'; end if;
                clean := clean || jsonb_build_object('holder',trim(details_in->>'holder'),'currency',details_in->>'currency');
                if details_in->>'format'='iban' then
                    if coalesce(details_in->>'iban','') !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'
                      or coalesce(details_in->>'bic','') !~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$' then raise exception 'Check IBAN and BIC'; end if;
                    clean := clean || jsonb_build_object('format','iban','iban',details_in->>'iban','bic',details_in->>'bic');
                else
                    if coalesce(details_in->>'sort','') !~ '^[0-9]{6}$' or coalesce(details_in->>'account','') !~ '^[0-9]{8}$'
                        then raise exception 'Check sort code and account number'; end if;
                    clean := clean || jsonb_build_object('format','uk','sort',details_in->>'sort','account',details_in->>'account');
                end if;
            end if;
        else raise exception 'Unknown method';
        end if;
        if exists(select from jsonb_each_text(clean) where value ~ '[[:cntrl:]]' or value ~ U&'[\202A-\202E\2066-\2069]') then raise exception 'Invalid text'; end if;
        if p_data->>'id' is null then
            insert into public.club_manual_methods(organisation_id,kind,details,enabled)
              values(p_org,k,clean,coalesce((p_data->>'enabled')::boolean,true)) returning * into item;
        else
            update public.club_manual_methods set details=clean,enabled=(p_data->>'enabled')::boolean,
                revision=revision+1,updated_at=now()
             where organisation_id=p_org and id=(p_data->>'id')::uuid and kind=k and revision=(p_data->>'revision')::int
             returning * into item;
            if not found then raise exception 'Refresh payment methods'; end if;
        end if;
        insert into public.club_finance_audit_log(organisation_id,user_id,action,entity_type,entity_id,after_state)
          values(p_org,auth.uid(),'manual_method_saved','club_manual_methods',item.id,
             jsonb_build_object('revision',item.revision,'enabled',item.enabled,'kind',k));
    elsif p_action is distinct from 'list' then raise exception 'Unknown operation'; end if;
    return coalesce((select jsonb_agg(to_jsonb(m)-'organisation_id' order by m.updated_at,m.id)
        from public.club_manual_methods m where organisation_id=p_org),'[]');
end;
$$;

-- Live manual alternatives only. Never change the issue's frozen automatic binding or expose a payer directory.
create function public.finance_issue_methods(p_issue uuid,p_staff_org uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare i public.current_finance_issue%rowtype;
begin
    select * into i from public.current_finance_issue where handle=p_issue;
    if not found then return '[]'; end if;
    if p_staff_org is null then
        if public.private_finance_request(p_issue) is null then return '[]'; end if;
    elsif p_staff_org<>i.organisation_id or public.club_finance_has_full_access(p_staff_org) is not true
       or public.finance_request_preview(p_staff_org,i.charge_id)->>'issue' is distinct from p_issue::text then
        return '[]';
    end if;
    if exists(select from public.club_manual_claims c where c.organisation_id=i.organisation_id and c.charge_id=i.charge_id and c.status='pending') then return '[]'; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('kind',m.kind,'details',m.details) order by m.kind,m.id)
        from public.club_manual_methods m where m.organisation_id=i.organisation_id and m.enabled
          and (m.kind<>'bank' or m.details->>'currency'=i.currency)),'[]');
end;
$$;
revoke all on function public.finance_manual_methods(uuid,text,jsonb),public.finance_issue_methods(uuid,uuid) from public,anon,service_role;
grant execute on function public.finance_manual_methods(uuid,text,jsonb),public.finance_issue_methods(uuid,uuid) to authenticated;

-- Existing IDs and labels remain intact, including archived defaults.
create function public.seed_finance_categories(p_org uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
    insert into public.club_finance_income_categories(organisation_id,code,name,system_defined)
    select p_org,d.code,d.name,true from (values
        ('sponsorship','Sponsorship'),
        ('grant','Grants and funding'),
        ('donation','Donations'),
        ('fundraising','Fundraising'),
        ('club_shop','Merchandise sales'),
        ('tournament_income','Tournament income'),
        ('ticket_sales','Ticket and event sales'),
        ('facility_income','Facility hire income'),
        ('advertising','Advertising income'),
        ('other','Other income')
    ) d(code,name)
    where not exists(select from public.club_finance_income_categories x
        where x.organisation_id=p_org and lower(trim(x.name))=lower(d.name))
    on conflict (organisation_id,code) do nothing;
    insert into public.club_finance_expense_categories(organisation_id,code,name,system_defined)
    select p_org,d.code,d.name,true from (values
        ('pitch_hire','Venue/pitch/court hire'),
        ('officials','Match officials'),
        ('equipment','Equipment'),
        ('kit_clothing','Kit and clothing'),
        ('league_fa_fees','League affiliation'),
        ('tournament_entry','Competition entry fees'),
        ('insurance','Insurance'),
        ('travel','Travel and transport'),
        ('coaching','Coaching and training'),
        ('medical_welfare','Medical and first aid'),
        ('marketing','Marketing and media'),
        ('administration','Administration'),
        ('other','Other expenses')
    ) d(code,name)
    where not exists(select from public.club_finance_expense_categories x
        where x.organisation_id=p_org and lower(trim(x.name))=lower(d.name))
    on conflict (organisation_id,code) do nothing;
end;
$$;
create function public.seed_finance_categories_on_club() returns trigger
language plpgsql security definer set search_path='' as $$
begin
    perform public.seed_finance_categories(new.id);
    return new;
end;
$$;
revoke all on function public.seed_finance_categories(uuid),public.seed_finance_categories_on_club() from public,anon,authenticated,service_role;
create trigger seed_finance_categories_on_club after insert or update of organisation_type on public.organisations
    for each row when(new.organisation_type='club') execute function public.seed_finance_categories_on_club();
do $$ declare org uuid; begin
    for org in select id from public.organisations where organisation_type='club' loop
        perform public.seed_finance_categories(org);
    end loop;
end $$;

revoke insert,update,delete,truncate on public.club_finance_income_categories,public.club_finance_expense_categories from public,anon,authenticated;
create function public.finance_category(p_org uuid,p_group text,p_name text default null,p_archive uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
    label text:=trim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
    cat uuid;
    tbl text;
    duplicate boolean;
begin
    if public.club_finance_has_full_access(p_org) is not true then raise insufficient_privilege; end if;
    if p_group not in ('income','expense') or p_group is null then raise exception 'Invalid group'; end if;
    tbl:='club_finance_'||p_group||'_categories';
    perform pg_advisory_xact_lock(hashtextextended(tbl||p_org::text,0));
    if p_archive is null then
        if label is null or length(label) not between 1 and 70 or lower(label)='uncategorised' then raise exception 'Invalid category'; end if;
        execute format('select exists(select from public.%I where organisation_id=$1 and lower(trim(name))=lower($2))',tbl)
            into duplicate using p_org,label;
        if duplicate then raise exception 'Name already used'; end if;
        execute format('insert into public.%I(organisation_id,code,name,system_defined) values($1,$2,$3,false) returning id',tbl)
            into cat using p_org,'custom_'||replace(gen_random_uuid()::text,'-',''),label;
    else
        execute format('update public.%I set active=false where organisation_id=$1 and id=$2 and active and not system_defined returning id',tbl)
            into cat using p_org,p_archive;
        if cat is null then raise exception 'Category unavailable'; end if;
    end if;
    insert into public.club_finance_audit_log(organisation_id,user_id,action,entity_type,entity_id)
        values(p_org,auth.uid(),case when p_archive is null then 'category_added' else 'category_archived' end,tbl,cat);
    return cat;
end;
$$;
revoke all on function public.finance_category(uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.finance_category(uuid,text,text,uuid) to authenticated;
commit;

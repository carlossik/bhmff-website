begin;

-- Only the current, explicitly identified private issue can be announced.
-- The recipient must already be a verified reader and still eligible today.
create function public.resolve_finance_whatsapp_reminder(p_org uuid,p_charge uuid,p_issue uuid)
returns table(contact_id uuid,player_id uuid,team_id uuid,recipient_name text,destination text)
language sql stable security definer set search_path='' as $$
    with eligible as (
        select distinct c.id as contact_id,i.player_id,i.team_id,c.display_name as recipient_name,
            g.whatsapp_phone as destination
        from public.current_finance_issue i
        join public.organisations o on o.id=i.organisation_id and o.status='active'
        join public.club_players p on p.id=i.player_id and p.organisation_id=p_org and p.active
        join public.club_squad_members m on m.id=i.member_id and m.active
            and (m.organisation_id,m.player_id,m.team_id,m.season_id)=(p_org,i.player_id,i.team_id,i.season_id)
        join public.club_finance_charge_balances b on b.id=i.charge_id and b.squad_member_id=m.id
            and (b.organisation_id,b.player_id,b.team_id,b.season_id)=(p_org,i.player_id,i.team_id,i.season_id)
            and (b.amount_due,b.currency,b.due_date,b.description)=(i.amount,i.currency,i.due_date,i.description)
            and b.payment_status in ('due','not_due','part_paid') and b.outstanding_amount>0
        join public.finance_request_readers r on r.issue_id=i.id
        join lateral public.finance_eligible_readers(p_org,i.player_id) a on a.user_id=r.user_id
            and a.address=r.address and a.contact_id=r.contact_id and a.verified_at=r.verified_at
        join public.communication_contacts c on c.id=r.contact_id and c.organisation_id=p_org
            and c.active and c.subject_type='guardian' and c.operational_whatsapp_enabled
        join public.club_calendar_guardians g on g.contact_id=c.id and g.player_id=i.player_id
            and g.revoked_at is null and g.verified_at=r.verified_at and g.verified_by is not null
            and g.whatsapp_phone=coalesce(c.whatsapp_e164,c.phone_e164)
        where i.organisation_id=p_org and i.handle=p_issue and i.charge_id=p_charge
          and g.whatsapp_phone ~ public.international_telephone_pattern()
          and not exists(select from public.club_manual_claims x
              where x.organisation_id=p_org and x.charge_id=p_charge and x.status='pending')
          and not exists(select from public.communication_contacts opted_out
              where opted_out.organisation_id=p_org and opted_out.active and not opted_out.operational_whatsapp_enabled
                and g.whatsapp_phone in (opted_out.phone_e164,opted_out.whatsapp_e164))
    )
    select * from eligible where (select count(*) from eligible)=1
$$;

revoke all on function public.resolve_finance_whatsapp_reminder(uuid,uuid,uuid)
    from public,anon,authenticated,service_role;
grant execute on function public.resolve_finance_whatsapp_reminder(uuid,uuid,uuid) to service_role;
commit;

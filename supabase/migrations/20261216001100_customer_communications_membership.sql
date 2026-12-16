begin;

-- Communications-specific predicate. Other product modules keep their existing access rules.
create function public.has_customer_communications_membership(p_org uuid, p_manage boolean)
returns boolean
language sql stable security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.organisation_memberships m
        join public.organisations o on o.id = m.organisation_id
        join public.profiles p on p.id = m.user_id
        where m.organisation_id = p_org
          and m.user_id = (select auth.uid())
          and m.role <> 'delegated_admin'
          and m.active and p.active and o.status = 'active'
          and (not p_manage or m.role in ('competition_manager', 'super_admin'))
    );
$$;
revoke all on function public.has_customer_communications_membership(uuid, boolean) from public;
grant execute on function public.has_customer_communications_membership(uuid, boolean) to authenticated;

alter policy communication_settings_member_select on public.communication_settings
    using (public.has_customer_communications_membership(organisation_id, false));
alter policy communication_contacts_member_select on public.communication_contacts
    using (public.has_customer_communications_membership(organisation_id, true));
alter policy communication_templates_member_select on public.communication_templates
    using (organisation_id is null or public.has_customer_communications_membership(organisation_id, false));

alter policy communication_settings_manager_write on public.communication_settings
    using (public.has_customer_communications_membership(organisation_id, true))
    with check (public.has_customer_communications_membership(organisation_id, true));
alter policy communication_contacts_manager_write on public.communication_contacts
    using (public.has_customer_communications_membership(organisation_id, true))
    with check (public.has_customer_communications_membership(organisation_id, true));
alter policy communication_templates_manager_write on public.communication_templates
    using (public.has_customer_communications_membership(organisation_id, true))
    with check (public.has_customer_communications_membership(organisation_id, true));

alter policy communication_messages_member_select on public.communication_messages
    using (public.has_customer_communications_membership(organisation_id, true));
alter policy communication_recipients_member_select on public.communication_recipients
    using (public.has_customer_communications_membership(organisation_id, true));
alter policy communication_deliveries_member_select on public.communication_deliveries
    using (public.has_customer_communications_membership(organisation_id, true));

commit;

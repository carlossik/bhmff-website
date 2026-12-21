import { calendarEmailInvitation } from "../_shared/calendarEmailInvitation.ts";
import { createAdminClient } from "../_shared/auth.ts";
import { jsonResponse } from "../_shared/http.ts";
import {
  sendWithProvider,
  channelDryRunEnabled,
} from "../_shared/communicationsProviders.ts";
import {
  loadWhatsAppConnection,
  connectionReady,
  listWhatsAppTemplates,
  checkClubWhatsAppReadiness,
  sendClubWhatsApp,
} from "../_shared/clubWhatsApp.ts";
import {
  sessionReminderText,
  reminderTemplateParameters,
  workerSecretMatches,
} from "../_shared/calendarReminders.ts";
import { calendarReplyButtons } from '../_shared/whatsapp/calendarReplies.ts'

function verifiedRsvpTemplate(template: { category: string; components: {
    type: string; text?: string; buttons?: { type: string; text: string }[]
  }[] }) {
  const body = template.components.find(component => component.type === "BODY")?.text;
  const buttons = template.components.find(component => component.type === "BUTTONS")?.buttons;
  return template.category === "UTILITY" &&
    body === "Please confirm availability for the {{1}} session on {{2}} at {{3}}. RSVP closes {{4}}." &&
    template.components.length === 2 && buttons?.length === 3 &&
    ["I'm In", "I'm Out", "Maybe"].every((label, index) => buttons[index].type === "QUICK_REPLY" && buttons[index].text === label);
}

// @ts-ignore
Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== "POST")
    return jsonResponse({ error: "Method not allowed." }, 405);
  const provided =
    request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
  // @ts-ignore
  if (
    !(await workerSecretMatches(
      provided,
      Deno.env.get("THQ_CALENDAR_WORKER_SECRET")?.trim() ?? "",
    ))
  )
    return jsonResponse({ error: "Unauthorised worker request." }, 401);
  try {
    const admin = createAdminClient();
    const appUrl = Deno.env.get("TOURNAMENTHQ_APP_URL")?.trim();
    if (!appUrl || !/^https:\/\//.test(appUrl))
      throw new Error("Configure the HTTPS TournamentHQ application URL.");
    const expiry = await admin.rpc("expire_season_pilots");
    if (expiry.error) throw expiry.error;
    const { data: claims, error } = await admin.rpc(
      "claim_calendar_reminders",
      { p_limit: 25 },
    );
    if (error) throw error;
    let accepted = 0,
      failed = 0;
    const followups = await admin.rpc("claim_calendar_rsvp_followups", { p_limit: 25 });
    if (followups.error) throw followups.error;
    const roster = Deno.env.get("THQ_CALENDAR_ROSTER_EMAIL_ENABLED") === "true"
      ? await admin.rpc("claim_calendar_roster_email", { p_limit: 25 })
      : { data: [], error: null };
    if (roster.error) throw roster.error;
    const jobs = [...(claims ?? []), ...(followups.data ?? []), ...(roster.data ?? [])];
    for (const claim of jobs) {
      const followupId = claim.followup_id as string | undefined;
      const trackingTable = followupId ? "club_calendar_rsvp_followups" : "club_calendar_reminders";
      const trackingId = followupId ?? claim.job_id;
      try {
        const { data: job, error: jobError } = await admin
          .from("club_calendar_reminders")
          .select("*,club_calendar_events(*),communication_contacts(*)")
          .eq("id", claim.job_id)
          .single();
        if (jobError) throw jobError;
        const event = job.club_calendar_events,
          contact = job.communication_contacts;
        const eligibility = await admin.rpc("calendar_guardian_targets", {
          p_event: event.id,
          p_contact: contact.id,
          p_channel: job.channel,
        });
        if (eligibility.error || !eligibility.data?.some((target: { squad_member_id: string | null }) =>
          target.squad_member_id === job.squad_member_id))
          throw new Error("This recipient no longer meets the calendar safeguarding requirements.");
        const [
          { data: org, error: orgError },
          { data: settings, error: settingsError },
        ] = await Promise.all([
          admin
            .from("organisations")
            .select(
              "name,status,subscription_status,trial_end,pilot_expires_at",
            )
            .eq("id", event.organisation_id)
            .single(),
          admin
            .from("communication_settings")
            .select("email_enabled,whatsapp_enabled,reply_to_email")
            .eq("organisation_id", event.organisation_id)
            .maybeSingle(),
        ]);
        if (orgError || settingsError)
          throw new Error("Unable to read organisation reminder settings.");
        // Recheck opt-outs and cancellations immediately before submitting to a provider.
        if (
          !contact.active ||
          contact.team_id !== event.team_id ||
          event.status !== "scheduled" ||
          new Date(event.starts_at).getTime() <= Date.now() ||
          org?.status !== "active" ||
          !["active", "trial", "past_due"].includes(org.subscription_status)
        )
          throw new Error("Session or recipient is no longer eligible.");
        if (followupId) {
          const request = await admin.from("club_calendar_rsvp_followups")
            .select("reminder_kind").eq("id", followupId).single();
          if (request.error) throw request.error;
          const current = await admin.rpc("calendar_followup_eligible", {
            p_invitation: job.id,
            p_kind: request.data.reminder_kind,
          });
          if (current.error) throw current.error;
          if (!current.data) {
            const skipped = await admin.from(trackingTable).update({ status: "skipped" }).eq("id", trackingId);
            if (skipped.error) throw skipped.error;
            continue;
          }
        }
        const url = `${appUrl.replace(/\/$/, "")}/calendar/respond#token=${claim.token}`;
        let result;
        if (job.channel === "email") {
          if (
            !contact.operational_email_enabled ||
            settings?.email_enabled === false ||
            !contact.email
          )
            throw new Error(
              "Email reminders are disabled for this recipient or organisation.",
            );
          const content = followupId
            ? { subject: `Session reminder: ${event.title}`, body: sessionReminderText(event, org.name, null) }
            : calendarEmailInvitation(event, org.name, url);
          result = await sendWithProvider({
            channel: "email",
            recipientName: contact.display_name,
            email: contact.email,
            phone: null,
            ...content,
            senderName: org.name,
            replyToEmail: settings?.reply_to_email ?? null,
            providerTemplateRef: null,
            variables: {},
          });
        } else {
          if (
            !contact.operational_whatsapp_enabled ||
            settings?.whatsapp_enabled === false
          )
            throw new Error(
              "WhatsApp reminders are disabled for this recipient or organisation.",
            );
          const connection = await loadWhatsAppConnection(
            admin,
            event.organisation_id,
          );
          if (!connectionReady(connection))
            throw new Error(
              "Connect your organisation WhatsApp account before using session reminders.",
            );
          const interactive = Deno.env.get("THQ_CALENDAR_WHATSAPP_RSVP_ENABLED") === "true" &&
            Boolean(job.squad_member_id && contact.subject_type === "guardian");
          if (interactive) {
            if (connection!.phone_number_id === "1338033572733418" ||
                connection!.phone_number_id === Deno.env.get("PLATFORM_CUSTOMER_META_PHONE_NUMBER_ID")?.trim() ||
                connection!.waba_id === "1069738962552805" ||
                connection!.waba_id === Deno.env.get("PLATFORM_CUSTOMER_META_WABA_ID")?.trim() ||
                (connection!.requires_customer_activation && !connection!.customer_activated_at) ||
                event.organisation_id === Deno.env.get("THQ_WHATSAPP_TEST_ORGANISATION_ID")?.trim()) {
              throw new Error("This account is not authorised for interactive invitations.");
            }
            const [readiness, templates, squad] = await Promise.all([
              checkClubWhatsAppReadiness(connection!),
              listWhatsAppTemplates(connection!),
              admin.from("teams").select("name").eq("id", event.team_id).eq("organisation_id", event.organisation_id).single(),
            ]);
            if (squad.error || !squad.data || readiness.assignment !== "found" ||
                !readiness.tasks.includes("MESSAGING") || readiness.accountHealth !== "AVAILABLE" ||
                readiness.senderHealth !== "AVAILABLE") {
              throw new Error("Resolve WhatsApp messaging restrictions before sending invitations.");
            }
            const template = templates.find((item) => item.name === "club_event_rsvp_invitation" &&
              item.language === "en_GB" && verifiedRsvpTemplate(item));
            if (!template) throw new Error("The interactive Utility RSVP invitation is awaiting approval.");
            const starts = new Date(event.starts_at);
            const deadline = new Date(starts.getTime() - Number(event.rsvp_cutoff_minutes ?? 0) * 60000);
            if (deadline.getTime() <= Date.now()) throw new Error("The RSVP deadline has passed.");
            const date = new Intl.DateTimeFormat("en-GB", {
              timeZone: event.timezone, dateStyle: "medium", timeStyle: "short",
            });
            const latest = await admin.rpc("calendar_guardian_targets", {
              p_event: event.id, p_contact: contact.id, p_channel: "whatsapp",
            });
            if (latest.error || !latest.data?.some((target: { squad_member_id: string | null }) =>
              target.squad_member_id === job.squad_member_id)) throw new Error("The guardian relationship no longer permits this invitation.");
            result = await sendClubWhatsApp(connection!, contact.whatsapp_e164 || contact.phone_e164, template, {
              "body:1": squad.data.name, "body:2": date.format(starts),
              "body:3": event.venue || "To be confirmed", "body:4": date.format(deadline),
            }, job.id, calendarReplyButtons(claim.token));
          } else {
            const name =
              Deno.env.get("THQ_CALENDAR_WHATSAPP_TEMPLATE")?.trim() ||
              "thq_session_reminder";
            const language =
              Deno.env.get("THQ_CALENDAR_WHATSAPP_LANGUAGE")?.trim() || "en_GB";
            const template = (await listWhatsAppTemplates(connection!)).find(
              (t) => t.name === name && t.language === language,
            );
            if (!template)
              throw new Error(
                "The approved utility session-reminder template is not available in this WhatsApp account.",
              );
            result = await sendClubWhatsApp(
              connection!,
              contact.whatsapp_e164 || contact.phone_e164,
              template,
              reminderTemplateParameters(event, org.name, url),
              job.id,
            );
          }
        }
        const simulated =
          channelDryRunEnabled(job.channel) ||
          result.provider === "mock" ||
          result.providerMessageId?.startsWith("dry-run-");
        const saved = await admin
          .from(trackingTable)
          .update({
            status: simulated ? "dry_run" : "accepted",
            provider_message_id: result.providerMessageId,
            ...(followupId ? {} : { error_message: null }),
          })
          .eq("id", trackingId);
        if (saved.error)
          throw new Error(
            "Submission status could not be saved; review the provider before resending.",
          );
        accepted++;
      } catch (error) {
        failed++;
        await admin
          .from(trackingTable)
          .update({
            status: "failed",
            ...(followupId ? {} : { error_message: error instanceof Error ? error.message.slice(0, 400) : "Reminder failed. Review configuration." }),
          })
          .eq("id", trackingId);
      }
    }
    return jsonResponse({ processed: jobs.length, accepted, failed });
  } catch {
    return jsonResponse(
      {
        error:
          "Calendar reminder processing failed. Check the worker configuration.",
      },
      500,
    );
  }
});

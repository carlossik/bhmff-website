import { calendarRsvpButtons } from '../_shared/calendarWhatsAppRsvp.ts';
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
  sendClubWhatsApp,
} from "../_shared/clubWhatsApp.ts";
import {
  sessionReminderText,
  reminderTemplateParameters,
  workerSecretMatches,
} from "../_shared/calendarReminders.ts";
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
    const academyOrganisationId = "c9dfebb2-b512-4f51-a635-68c1038f8a88";
    const crossTeamEnabled = Deno.env.get("THQ_ACADEMY_CROSS_TEAM_REMINDERS_ENABLED") === "true";
    const { data: claims, error } = await admin.rpc(
      crossTeamEnabled
        ? "claim_calendar_reminders_with_academy_guardians"
        : "claim_calendar_reminders",
      { p_limit: 25 },
    );
    if (error) throw error;
    let accepted = 0,
      failed = 0;
    if (Deno.env.get("THQ_ACADEMY_AUTOMATED_RSVP_FOLLOWUPS_ENABLED") === "true") {
      const queued = await admin.rpc("queue_due_academy_rsvp_followups", {p_limit:25});
      if (queued.error) throw queued.error;
    }
    const followups = await admin.rpc("claim_calendar_rsvp_followups", { p_limit: 25 });
    if (followups.error) throw followups.error;
    const roster = Deno.env.get("THQ_CALENDAR_ROSTER_EMAIL_ENABLED") === "true"
      ? await admin.rpc("claim_calendar_roster_email", { p_limit: 25 })
      : { data: [], error: null };
    if (roster.error) throw roster.error;
    const rosterJobs = (roster.data ?? []).map((claim: Record<string, unknown>) => ({ ...claim, roster_email: true }));
    const jobs = [...(claims ?? []), ...(followups.data ?? []), ...rosterJobs];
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
        const eligibility = await admin.rpc(claim.roster_email ? "calendar_invitation_targets" : "calendar_guardian_targets", {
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
          (contact.team_id !== event.team_id && !(crossTeamEnabled && !claim.roster_email &&
            event.organisation_id === academyOrganisationId && job.squad_member_id)) ||
          event.status !== "scheduled" ||
          new Date(event.starts_at).getTime() <= Date.now() ||
          org?.status !== "active" ||
          !["active", "trial", "past_due"].includes(org.subscription_status)
        )
          throw new Error("Session or recipient is no longer eligible.");
        if (followupId) {
          const current = await admin.rpc("calendar_followup_eligible", { p_invitation: job.id });
          if (current.error) throw current.error;
          if (!current.data) {
            const skipped = await admin.from(trackingTable).update({ status: "skipped" }).eq("id", trackingId);
            if (skipped.error) throw skipped.error;
            continue;
          }
        }
        if (claim.roster_email) {
          const current = await admin.rpc("calendar_roster_email_still_eligible", { p_invitation: job.id });
          if (current.error) throw current.error;
          if (!current.data) throw new Error("The roster invitation is no longer eligible.");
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
          result = await sendWithProvider({
            channel: "email",
            recipientName: contact.display_name,
            email: contact.email,
            phone: null,
            ...(claim.roster_email
              ? calendarEmailInvitation(event, org.name, url)
              : { subject: `Session reminder: ${event.title}`, body: sessionReminderText(event, org.name, followupId ? null : url) }),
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
          const workflowPilot = Deno.env.get("THQ_VERSIONED_CALENDAR_WHATSAPP_ORGANISATION_ID")?.trim();
          if (workflowPilot && event.organisation_id === workflowPilot) {
            if (followupId) throw new Error("Versioned WhatsApp follow-ups require a separately reviewed workflow.");
            const origin = Deno.env.get("SUPABASE_URL")?.trim().replace(/\/$/, "");
            const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
            if (!origin || !serviceKey) throw new Error("Calendar Communications runtime is unavailable.");
            const response = await fetch(origin + "/functions/v1/communications", {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + serviceKey,
                "apikey": serviceKey,
                "Content-Type": "application/json",
                "x-calendar-worker-secret": provided,
              },
              body: JSON.stringify({ action: "calendar_whatsapp_workflow", jobId: job.id, token: claim.token }),
            });
            const receipt = await response.json();
            if (!response.ok || typeof receipt?.providerMessageId !== "string") {
              throw new Error("The private Calendar WhatsApp delivery was not confirmed. Check Communications history.");
            }
            result = { provider: "meta", providerMessageId: receipt.providerMessageId };
          } else {
            const connection = await loadWhatsAppConnection(
              admin,
              event.organisation_id,
            );
            if (!connectionReady(connection))
              throw new Error(
                "Connect your organisation WhatsApp account before using session reminders.",
              );
            const interactive = event.organisation_id === academyOrganisationId && Boolean(job.squad_member_id) &&
              Deno.env.get("THQ_ACADEMY_WHATSAPP_RSVP_ENABLED") === "true";
            const name = interactive ? Deno.env.get("THQ_ACADEMY_WHATSAPP_RSVP_TEMPLATE")?.trim() :
              (Deno.env.get("THQ_CALENDAR_WHATSAPP_TEMPLATE")?.trim() || "thq_session_reminder");
            const language =
              Deno.env.get("THQ_CALENDAR_WHATSAPP_LANGUAGE")?.trim() || "en_GB";
            const template = (await listWhatsAppTemplates(connection!)).find(
              (t) => t.name === name && t.language === language,
            );
            if (!template)
              throw new Error(
                "The approved utility session-reminder template is not available in this WhatsApp account.",
              );
            const parameters=reminderTemplateParameters(event,org.name,url);
            if(interactive) {
              const {data,error}=await admin.from("club_squad_members")
                .select("club_players!inner(first_name)").eq("id",job.squad_member_id)
                .eq("organisation_id",event.organisation_id).eq("team_id",event.team_id).eq("season_id",event.season_id).single();
              const player=(data?.club_players as unknown as {first_name?:string}|undefined)?.first_name;
              if(error || !player) throw new Error("The invited participant could not be resolved.");
              parameters["body:6"]=player.trim().replace(/\s+/g," ");
            }
            result = await sendClubWhatsApp(
              connection!,
              contact.whatsapp_e164 || contact.phone_e164,
              template,
              parameters,
              job.id,
              interactive ? calendarRsvpButtons(template, claim.token) : [],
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

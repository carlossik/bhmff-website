import { useRsvpDeadline } from "../../services/useRsvpDeadline";
import { useEffect, useState } from "react";
import { CalendarDays, Check, CircleHelp, Clock3, MapPin, X } from "lucide-react";
import { supabase } from "../../lib/supabaseClient";

type Answer = "yes" | "no" | "maybe";
type Details = {
  title: string;
  organisation: string;
  startsAt: string;
  responseDeadline?: string;
  endsAt: string;
  timezone: string;
  venue: string;
  response: Answer | null;
  alreadyResponded?: boolean;
  playerName?: string | null;
};
const choices = [
  { value: "yes", label: "Accept", saved: "Accepted", icon: Check },
  { value: "no", label: "Decline", saved: "Declined", icon: X },
  { value: "maybe", label: "Maybe", saved: "Maybe", icon: CircleHelp },
] as const;

export function CalendarResponsePage() {
  const [details, setDetails] = useState<Details | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
  useEffect(() => {
    let active = true;
    setBusy(true);
    setDetails(null);
    setAnswer(null);
    setError("");
    void supabase.rpc("calendar_rsvp", { p_token: token, p_response: null }).then(({ data, error: loadError }) => {
      if (!active) return;
      if (loadError || !data) setError("This session link is invalid, cancelled or expired.");
      else {
        setDetails(data as Details);
        setAnswer((data as Details).response);
      }
      setBusy(false);
    });
    return () => { active = false; };
  }, [token]);

  const deadline = Date.parse(details?.responseDeadline ?? details?.startsAt ?? "");
  const { closed, label } = useRsvpDeadline(deadline, details?.timezone);
  const saved = choices.find(choice => choice.value === details?.response);
  async function confirm() {
    if (busy || closed || deadline <= Date.now() || details?.alreadyResponded || !answer || answer === details?.response) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: replyError } = await supabase.rpc("calendar_rsvp", { p_token: token, p_response: answer });
      if (replyError || !data) throw new Error("Your response could not be saved. The invitation may be closed or expired.");
      setDetails(data as Details);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save response.");
    } finally {
      setBusy(false);
    }
  }

  const date = details && new Intl.DateTimeFormat("en-GB", {
    timeZone: details.timezone, weekday: "long", day: "numeric", month: "long",
  }).format(new Date(details.startsAt));
  const times = details && new Intl.DateTimeFormat("en-GB", {
    timeZone: details.timezone, hour: "2-digit", minute: "2-digit", hour12: false,
  });
  return (
    <main className="min-h-screen bg-[#09150e] px-4 py-6 text-white sm:py-10">
      <section className="mx-auto max-w-xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold text-lime-300">TournamentHQ</p>
          {details && <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${closed ? "bg-white/10 text-slate-300" : "bg-green-950 text-emerald-300"}`}>
            {details.response ? "RSVP recorded" : closed ? "RSVP closed" : "RSVP open"}
          </span>}
        </header>
        <h1 className="text-xl font-bold">Event invitation</h1>
        {busy && !details && <p role="status" className="text-sm text-slate-300">Loading your invitation…</p>}
        {error && <p role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm text-amber-200">{error}</p>}
        {details && times && <>
          <section className="rounded-2xl border border-emerald-400/20 bg-[#102c1c] p-4 sm:p-6">
            <h2 className="break-words text-2xl font-bold">{details.title}</h2>
            <p className="my-2 text-sm text-slate-300">{details.organisation}</p>
            <ul className="mt-4 space-y-2 text-sm">
              <li className="flex gap-2"><CalendarDays className="h-4 w-4 shrink-0 text-lime-300" />{date}</li>
              <li className="flex gap-2"><Clock3 className="h-4 w-4 shrink-0 text-lime-300" />
                {times.format(new Date(details.startsAt))} – {times.format(new Date(details.endsAt))}</li>
              {label && <li>RSVP deadline: {label}</li>}
              <li className="flex gap-2"><MapPin className="h-4 w-4 shrink-0 text-lime-300" />{details.venue || "Venue to be confirmed"}</li>
            </ul>
          </section>
          {details.playerName && <p className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
            <span className="text-slate-300">Responding for</span> <strong className="ml-2">{details.playerName}</strong>
          </p>}
          {!closed && !details.alreadyResponded && !details.response && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void confirm(); }}>
            <fieldset disabled={busy} className="min-w-0">
              <legend className="mb-3 text-base font-bold">{details.playerName ? `Can ${details.playerName} attend?` : "Can you attend?"}</legend>
              <div className="grid grid-cols-3 gap-2">
                {choices.map(({ value, label, icon: Icon }) => <button key={value} type="button" aria-pressed={answer === value}
                  onClick={() => setAnswer(value)}
                  className={`flex min-h-12 min-w-0 flex-wrap items-center justify-center gap-1 rounded-xl border px-1 py-2 text-sm font-bold ${answer === value ? "border-lime-300 bg-lime-300 text-[#102008]" : "border-white/15 bg-white/5"}`}>
                  <Icon className="h-4 w-4 shrink-0" />{label}
                </button>)}
              </div>
            </fieldset>
            <button type="submit" disabled={busy || !answer || answer === details.response}
              className="w-full rounded-xl bg-lime-300 px-4 py-3 font-bold text-[#102008] disabled:opacity-50">
              {busy ? "Saving…" : "Confirm RSVP"}
            </button>
          </form>}
          {saved && <div role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4">
            <strong className="text-lime-300">RSVP saved · {saved.saved}</strong>
            <p className="mt-1 text-sm text-slate-200">{details?.alreadyResponded ? "A response has already been recorded for this participant." : "Your response has been recorded."}</p>
          </div>}
        </>}
      </section>
    </main>
  );
}

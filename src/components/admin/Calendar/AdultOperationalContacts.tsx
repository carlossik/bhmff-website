import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { hasInternationalTelephoneShape } from "../../../../supabase/functions/_shared/internationalTelephone";
import { parseTelephone } from "../../../lib/telephone";

type Option = { id: string; name: string };
type AdultContact = {
  kind: "official" | "player";
  person_id: string;
  label: string;
  phone: string | null;
  consent: boolean | null;
};
const identity = (contact: AdultContact) => `${contact.kind}:${contact.person_id}`;
const field = "mt-1 block min-h-11 w-full rounded-lg border border-[var(--thq-admin-border,#526654)] bg-[var(--thq-admin-input,#142019)] px-3 text-[var(--thq-admin-text,#fff)]";

export function AdultOperationalContacts({ organisationId, teams, seasons }: {
  organisationId: string; teams: Option[]; seasons: Option[];
}) {
  const [team, setTeam] = useState("");
  const [season, setSeason] = useState("");
  const [contacts, setContacts] = useState<AdultContact[]>([]);
  const [selected, setSelected] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState("unchanged");
  const [staffAdult, setStaffAdult] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const person = contacts.find((item) => identity(item) === selected);

  useEffect(() => {
    let active = true;
    setContacts([]);
    setSelected("");
    setPhone("");
    setConsent("unchanged");
    setError("");
    if (team && season) {
      void supabase.rpc("list_adult_operational_contacts", {
        p_org: organisationId, p_team: team, p_season: season,
      }).then(({ data, error }) => {
        if (!active) return;
        if (error) setError(error.message);
        else setContacts(data ?? []);
      });
    }
    return () => { active = false; };
  }, [organisationId, team, season, revision]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!person || busy) return;
    setError("");
    setStatus("");
    const enteredPhone = phone.trim();
    const parsedPhone = parseTelephone(enteredPhone)?.number;
    const destination = consent === "withdraw" && person.phone === enteredPhone ? enteredPhone : parsedPhone;
    if (!hasInternationalTelephoneShape(enteredPhone) || !destination) {
      setError("Enter a valid international WhatsApp number.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc("save_adult_operational_contact", {
        p_org: organisationId, p_team: team, p_season: season,
        p_kind: person.kind, p_person: person.person_id, p_phone: destination, p_consent: consent,
        p_staff_adult: staffAdult,
      });
      if (error) throw new Error(error.message);
      setStatus("Adult contact saved.");
      setRevision((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save contact.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="mt-3 rounded-xl border border-[var(--thq-admin-border,#526654)] p-4">
    <summary className="cursor-pointer font-bold">Link adult contact</summary>
    <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label>Team<select aria-label="Team" required className={field} disabled={busy} value={team}
        onChange={(event) => { setStatus(""); setSelected(""); setTeam(event.target.value); }}>
        <option value="">Choose team</option>
        {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Season<select aria-label="Season" required className={field} disabled={busy} value={season}
        onChange={(event) => { setStatus(""); setSelected(""); setSeason(event.target.value); }}>
        <option value="">Choose active season</option>
        {seasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="sm:col-span-2">Staff member or adult player
        <select aria-label="Staff member or adult player" required className={field} disabled={busy || !contacts.length} value={selected}
          onChange={(event) => {
            const item = contacts.find((contact) => identity(contact) === event.target.value);
            setStatus(""); setSelected(event.target.value); setPhone(item?.phone ?? ""); setConsent("unchanged"); setStaffAdult(false);
          }}>
          <option value="">Choose an eligible person</option>
          {contacts.map((item) => <option key={identity(item)} value={identity(item)}>
            {item.label} · {item.kind === "player" ? "Adult player" : "Team staff"}
          </option>)}
        </select>
      </label>
      {person && <>
        <label>WhatsApp number<input type="tel" autoComplete="tel" required className={field}
          disabled={busy} value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
        <label>WhatsApp consent<select aria-label="WhatsApp consent" className={field} disabled={busy} value={consent}
          onChange={(event) => setConsent(event.target.value)}>
          <option value="unchanged">Keep current consent</option>
          <option value="grant">Record explicit consent</option>
          <option value="withdraw">Withdraw consent</option>
        </select></label>
        {person.kind === "official" && consent !== "withdraw" &&
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" required checked={staffAdult} disabled={busy}
              onChange={(event) => setStaffAdult(event.target.checked)} />
            I confirm this staff member is an adult.
          </label>}
        <p className="text-sm sm:col-span-2">
          {person.consent === null ? "No consent recorded here." : person.consent ? "Consent recorded." : "WhatsApp disabled."}
          {" "}Changing the number requires fresh consent.
        </p>
        <button type="submit" disabled={busy} className="btn primary min-h-11 rounded-xl px-4 py-2 font-bold">
          Save adult contact
        </button>
      </>}
      {error && <p className="sm:col-span-2" role="alert">{error}</p>}
      {status && <p className="sm:col-span-2" role="status">{status}</p>}
    </form>
  </details>;
}

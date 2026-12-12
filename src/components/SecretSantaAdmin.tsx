import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { trpc } from "@/providers/trpc";

type DrawStatus = "not_started" | "active" | "paused" | "completed";
interface EventFormState {
  title: string;
  exchangeAt: string;
  budget: string;
  location: string;
  rules: string;
  registrationOpen: boolean;
  selfSignup: boolean;
  requireApproval: boolean;
  avoidReciprocal: boolean;
  previousEventId: string;
  showOnHome: boolean;
}
const emptyForm = (): EventFormState => ({
  title: `Babbo Natale Segreto ${new Date().getFullYear()}`,
  exchangeAt: "", budget: "", location: "", rules: "", registrationOpen: false,
  selfSignup: false, requireApproval: true, avoidReciprocal: false, previousEventId: "", showOnHome: true,
});
const messageOf = (error: unknown) => error instanceof Error ? error.message : "Operazione non riuscita.";
function toLocalInput(value: Date | null): string {
  if (!value) return "";
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}
function payloadOf(form: EventFormState) {
  return {
    title: form.title, exchangeAt: form.exchangeAt ? new Date(form.exchangeAt).toISOString() : null,
    budget: form.budget, location: form.location, rules: form.rules,
    registrationOpen: form.registrationOpen, selfSignup: form.selfSignup, requireApproval: form.requireApproval,
    avoidReciprocal: form.avoidReciprocal, previousEventId: form.previousEventId ? Number(form.previousEventId) : null,
    showOnHome: form.showOnHome,
  };
}
function statusLabel(status: DrawStatus) {
  return { not_started: "Non avviata", active: "In corso", paused: "Sospesa", completed: "Completata" }[status];
}

function Fields({ form, setForm, previousEvents, idPrefix }: {
  form: EventFormState;
  setForm: (form: EventFormState) => void;
  previousEvents: Array<{ id: number; title: string }>;
  idPrefix: string;
}) {
  const set = <K extends keyof EventFormState>(key: K, value: EventFormState[K]) => setForm({ ...form, [key]: value });
  return (
    <>
      <label className="flabel" htmlFor={`${idPrefix}-title`}>Titolo</label>
      <input className="finput" id={`${idPrefix}-title`} value={form.title} onChange={(e) => set("title", e.target.value)} required maxLength={160} />
      <div className="frow">
        <div><label className="flabel" htmlFor={`${idPrefix}-date`}>Data e ora dello scambio</label><input className="finput" id={`${idPrefix}-date`} type="datetime-local" value={form.exchangeAt} onChange={(e) => set("exchangeAt", e.target.value)} /></div>
        <div><label className="flabel" htmlFor={`${idPrefix}-budget`}>Budget massimo</label><input className="finput" id={`${idPrefix}-budget`} value={form.budget} onChange={(e) => set("budget", e.target.value)} placeholder="Es. 10 €" maxLength={80} /></div>
      </div>
      <label className="flabel" htmlFor={`${idPrefix}-place`}>Luogo</label>
      <input className="finput" id={`${idPrefix}-place`} value={form.location} onChange={(e) => set("location", e.target.value)} maxLength={255} />
      <label className="flabel" htmlFor={`${idPrefix}-rules`}>Indicazioni e regolamento</label>
      <textarea className="ftext" id={`${idPrefix}-rules`} value={form.rules} onChange={(e) => set("rules", e.target.value)} maxLength={5000} placeholder="Regole del regalo, indicazioni per lo scambio…" />
      <div className="santa-admin-options">
        <label><input type="checkbox" checked={form.registrationOpen} onChange={(e) => set("registrationOpen", e.target.checked)} /> Iscrizioni aperte</label>
        <label><input type="checkbox" checked={form.selfSignup} onChange={(e) => set("selfSignup", e.target.checked)} /> Consenti iscrizione autonoma</label>
        <label><input type="checkbox" checked={form.requireApproval} onChange={(e) => set("requireApproval", e.target.checked)} /> Richiedi approvazione staff</label>
        <label><input type="checkbox" checked={form.showOnHome} onChange={(e) => set("showOnHome", e.target.checked)} /> Mostra la card in Home</label>
      </div>
      <fieldset className="santa-admin-rules">
        <legend>Regole di abbinamento</legend>
        <label><input type="checkbox" checked={form.avoidReciprocal} onChange={(e) => set("avoidReciprocal", e.target.checked)} /> Evita coppie reciproche A→B e B→A</label>
        <label className="flabel" htmlFor={`${idPrefix}-previous`}>Escludi abbinamenti dell’edizione precedente</label>
        <select className="fselect" id={`${idPrefix}-previous`} value={form.previousEventId} onChange={(e) => set("previousEventId", e.target.value)}>
          <option value="">Nessuna edizione precedente</option>
          {previousEvents.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}
        </select>
        <small>I nomi vengono abbinati all’edizione precedente tramite lo stesso nome visualizzato normalizzato.</small>
      </fieldset>
    </>
  );
}

function PersonalLink({ participant, eventId, eventTitle, onChanged }: {
  participant: { id: number; displayName: string; accessToken: string };
  eventId: number;
  eventTitle: string;
  onChanged: () => void;
}) {
  const link = `${window.location.origin}${window.location.pathname}#babbo=${participant.accessToken}`;
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const regenerate = trpc.secretSanta.regenerateToken.useMutation({ onSuccess: onChanged });
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(link, { width: 220, margin: 2, color: { dark: "#243b53", light: "#f5f5f0" } }).then((value) => { if (live) setQr(value); });
    return () => { live = false; };
  }, [link]);
  const shareText = encodeURIComponent(`Ciao ${participant.displayName}! ${eventTitle}: apri il tuo link personale per scoprire il tuo abbinamento. ${link}`);
  return (
    <div className="santa-personal-link">
      <b>Accesso personale · {participant.displayName}</b>
      <p>Il token è casuale e non prevedibile. Non pubblicare questo pannello: il link dà accesso al solo abbinamento personale.</p>
      {qr && <img src={qr} alt={`QR Code personale per ${participant.displayName}`} />}
      <label className="flabel" htmlFor={`santa-link-${participant.id}`}>Link personale</label>
      <input className="finput" id={`santa-link-${participant.id}`} readOnly value={link} onFocus={(e) => e.target.select()} />
      <div className="santa-admin-actions">
        <button type="button" className="savebtn" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>{copied ? "Copiato!" : "Copia link"}</button>
        <a className="savebtn santa-whatsapp" href={`https://wa.me/?text=${shareText}`} target="_blank" rel="noreferrer">Condividi su WhatsApp</a>
        <button type="button" className="logoutbtn" disabled={regenerate.isPending} onClick={() => {
          if (window.confirm("Rigenerare il link? Il vecchio link smetterà di funzionare, ma l’abbinamento non cambierà.")) regenerate.mutate({ eventId, participantId: participant.id });
        }}>Rigenera link</button>
      </div>
      {regenerate.error && <p className="santa-error">{messageOf(regenerate.error)}</p>}
    </div>
  );
}

export default function SecretSantaAdmin() {
  const utils = trpc.useUtils();
  const eventsQuery = trpc.secretSanta.listEvents.useQuery();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<EventFormState>(emptyForm);
  const [form, setForm] = useState<EventFormState>(emptyForm);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const detailQuery = trpc.secretSanta.getEvent.useQuery({ eventId: selectedId ?? 0 }, { enabled: selectedId !== null });
  const detail = detailQuery.data;
  const event = detail?.event;
  const participants = useMemo(() => detail?.participants ?? [], [detail?.participants]);
  const locked = Boolean(event && event.drawStatus !== "not_started");

  const refresh = () => {
    setError(""); setMessage("Operazione completata.");
    utils.secretSanta.listEvents.invalidate();
    utils.secretSanta.getEvent.invalidate();
    utils.secretSanta.getPublic.invalidate();
    utils.secretSanta.getHome.invalidate();
    utils.secretSanta.getWishlist.invalidate();
  };
  const failed = (err: unknown) => { setMessage(""); setError(messageOf(err)); };
  const create = trpc.secretSanta.createEvent.useMutation({
    onSuccess: async () => {
      setCreating(false); setCreateForm(emptyForm()); setMessage("Evento creato.");
      const events = await utils.secretSanta.listEvents.fetch();
      setSelectedId(events.find((e) => !e.archived)?.id ?? events[0]?.id ?? null);
      refresh();
    }, onError: failed,
  });
  const update = trpc.secretSanta.updateEvent.useMutation({ onSuccess: refresh, onError: failed });
  const add = trpc.secretSanta.addParticipant.useMutation({ onSuccess: refresh, onError: failed });
  const addBulk = trpc.secretSanta.addParticipantsBulk.useMutation({
    onSuccess: (data) => { refresh(); setMessage(`Aggiunti: ${data.added}.${data.duplicates.length ? ` Duplicati ignorati: ${data.duplicates.join(", ")}.` : ""}`); },
    onError: failed,
  });
  const updateParticipant = trpc.secretSanta.updateParticipant.useMutation({ onSuccess: () => { setEditingId(null); refresh(); }, onError: failed });
  const deleteParticipant = trpc.secretSanta.deleteParticipant.useMutation({ onSuccess: refresh, onError: failed });
  const addExclusion = trpc.secretSanta.addExclusion.useMutation({ onSuccess: refresh, onError: failed });
  const deleteExclusion = trpc.secretSanta.deleteExclusion.useMutation({ onSuccess: refresh, onError: failed });
  const deleteWishlist = trpc.secretSanta.deleteWishlist.useMutation({ onSuccess: refresh, onError: failed });
  const start = trpc.secretSanta.startDraw.useMutation({ onSuccess: refresh, onError: failed });
  const pause = trpc.secretSanta.setDrawPaused.useMutation({ onSuccess: refresh, onError: failed });
  const archive = trpc.secretSanta.archiveEvent.useMutation({ onSuccess: refresh, onError: failed });
  const reset = trpc.secretSanta.resetEvent.useMutation({ onSuccess: refresh, onError: failed });
  const check = trpc.secretSanta.checkSolution.useQuery({ eventId: selectedId ?? 0 }, { enabled: false });

  const [newName, setNewName] = useState("");
  const [newPin, setNewPin] = useState("");
  const [bulkNames, setBulkNames] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState<"pending" | "approved">("approved");
  const [editPin, setEditPin] = useState("");
  const [removePin, setRemovePin] = useState(false);
  const [linkId, setLinkId] = useState<number | null>(null);
  const [giverId, setGiverId] = useState("");
  const [receiverId, setReceiverId] = useState("");
  const [reciprocal, setReciprocal] = useState(true);

  useEffect(() => {
    if (selectedId === null && eventsQuery.data?.length) {
      setSelectedId(eventsQuery.data.find((e) => !e.archived)?.id ?? eventsQuery.data[0].id);
    }
  }, [eventsQuery.data, selectedId]);
  useEffect(() => {
    if (!event) return;
    setForm({
      title: event.title, exchangeAt: toLocalInput(event.exchangeAt), budget: event.budget, location: event.location,
      rules: event.rules, registrationOpen: event.registrationOpen, selfSignup: event.selfSignup,
      requireApproval: event.requireApproval, avoidReciprocal: event.avoidReciprocal,
      previousEventId: event.previousEventId?.toString() ?? "", showOnHome: event.showOnHome,
    });
    setEditingId(null); setLinkId(null); setGiverId(""); setReceiverId(""); setError(""); setMessage("");
  }, [event?.id]);

  const authorizeReset = () => !locked || window.confirm("Attenzione: questa modifica annullerà TUTTI gli abbinamenti precedenti e azzererà l’avanzamento. Vuoi continuare?");
  const nameOf = (id: number) => participants.find((p) => p.id === id)?.displayName ?? `#${id}`;
  const startEdit = (participant: NonNullable<typeof detail>["participants"][number]) => {
    setEditingId(participant.id); setEditName(participant.displayName); setEditStatus(participant.status);
    setEditPin(""); setRemovePin(false); setLinkId(null);
  };
  const previousEvents = (eventsQuery.data ?? []).filter((e) => e.id !== selectedId && e.progress.total > 0);

  return (
    <div className="santa-admin">
      <div className="formcard">
        <div className="santa-admin-heading">
          <div><h4>Babbo Natale Segreto</h4><p className="sub">Crea l’evento, gestisci i partecipanti e avvia estrazioni segrete e persistenti.</p></div>
          <button className="savebtn" type="button" onClick={() => { setCreating(!creating); setError(""); setMessage(""); }}>{creating ? "Chiudi" : "Nuovo evento"}</button>
        </div>
        {creating && (
          <form className="santa-admin-create" onSubmit={(e) => { e.preventDefault(); setError(""); create.mutate(payloadOf(createForm)); }}>
            <Fields form={createForm} setForm={setCreateForm} previousEvents={eventsQuery.data ?? []} idPrefix="santa-new" />
            <button className="savebtn" type="submit" disabled={create.isPending}>{create.isPending ? "Creazione…" : "Crea evento"}</button>
          </form>
        )}
        <label className="flabel" htmlFor="santa-event-select">Evento da gestire</label>
        <select className="fselect" id="santa-event-select" value={selectedId ?? ""} onChange={(e) => { setSelectedId(Number(e.target.value)); setCreating(false); }}>
          {!eventsQuery.data?.length && <option value="">Nessun evento</option>}
          {(eventsQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.title} · {statusLabel(item.drawStatus)}{item.archived ? " · Archiviato" : ""}</option>)}
        </select>
        {eventsQuery.isLoading && <p className="sub">Caricamento eventi…</p>}
        {message && <p className="santa-success" role="status">{message}</p>}
        {error && <p className="santa-error" role="alert">{error}</p>}
      </div>

      {event && (
        <>
          {event.archived && <div className="santa-admin-warning">Evento archiviato: è visibile qui come storico, ma non è più pubblico né modificabile.</div>}
          <form className="formcard" onSubmit={(e) => {
            e.preventDefault();
            const rulesChanged = event.avoidReciprocal !== form.avoidReciprocal || (event.previousEventId?.toString() ?? "") !== form.previousEventId;
            if (rulesChanged && !authorizeReset()) return;
            update.mutate({ eventId: event.id, ...payloadOf(form), confirmReset: rulesChanged && locked });
          }}>
            <h4>Impostazioni evento</h4>
            <Fields form={form} setForm={setForm} previousEvents={previousEvents} idPrefix="santa-edit" />
            <button className="savebtn" type="submit" disabled={update.isPending || event.archived}>Salva impostazioni</button>
          </form>

          <section className="formcard santa-admin-progress">
            <h4>Estrazione e avanzamento</h4>
            <div className="santa-admin-progress-head"><b>{statusLabel(event.drawStatus)}</b><span>{detail!.progress.completed}/{detail!.progress.total} completate · {detail!.progress.remaining} rimanenti</span></div>
            <div className="santa-progress-track" role="progressbar" aria-valuenow={detail!.progress.percent} aria-valuemin={0} aria-valuemax={100}><i style={{ transform: `scaleX(${detail!.progress.percent / 100})` }} /></div>
            <p className="sub">Per privacy qui vedi soltanto gli stati, non l’elenco degli abbinamenti.</p>
            <div className="santa-admin-actions">
              <button type="button" className="logoutbtn" disabled={check.isFetching || event.archived} onClick={() => check.refetch()}>{check.isFetching ? "Verifica…" : "Verifica soluzione"}</button>
              {event.drawStatus === "not_started" && <button type="button" className="savebtn" disabled={start.isPending || event.archived} onClick={() => {
                if (window.confirm(`Avviare l’estrazione per ${detail!.progress.total} partecipanti? Tutti gli abbinamenti saranno generati ora e l’elenco verrà bloccato.`)) start.mutate({ eventId: event.id });
              }}>Avvia estrazione</button>}
              {event.drawStatus === "active" && <button type="button" className="logoutbtn" onClick={() => pause.mutate({ eventId: event.id, paused: true })}>Sospendi estrazioni</button>}
              {event.drawStatus === "paused" && <button type="button" className="savebtn" onClick={() => pause.mutate({ eventId: event.id, paused: false })}>Riprendi estrazioni</button>}
            </div>
            {check.data && <p role="status" className={check.data.possible ? "santa-success" : "santa-error"}>{check.data.message}</p>}
            {check.error && <p className="santa-error">{messageOf(check.error)}</p>}
          </section>

          <section className="formcard">
            <div className="santa-admin-heading"><div><h4>Partecipanti</h4><p className="sub">Totale: {participants.length} · In attesa di approvazione: {participants.filter((p) => p.status === "pending").length}</p></div></div>
            {locked && <p className="santa-admin-warning">Elenco bloccato. Nome, stato, aggiunte ed eliminazioni richiedono una conferma e annullano gli abbinamenti precedenti. PIN e link possono invece essere gestiti senza modificare gli abbinamenti.</p>}
            <div className="santa-admin-addgrid">
              <form onSubmit={(e) => {
                e.preventDefault(); if (!authorizeReset()) return;
                add.mutate({ eventId: event.id, displayName: newName, pin: newPin || undefined, confirmReset: locked });
                setNewName(""); setNewPin("");
              }}>
                <h5>Aggiungi una persona</h5>
                <label className="flabel" htmlFor="santa-new-name">Nome visualizzato</label>
                <input className="finput" id="santa-new-name" value={newName} onChange={(e) => setNewName(e.target.value)} required minLength={2} placeholder="Es. Marco R." />
                <label className="flabel" htmlFor="santa-new-pin">PIN facoltativo</label>
                <input className="finput" id="santa-new-pin" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" pattern="\d{4,8}" />
                <button className="savebtn" type="submit" disabled={add.isPending || event.archived}>Aggiungi partecipante</button>
              </form>
              <form onSubmit={(e) => {
                e.preventDefault();
                const names = bulkNames.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
                if (!names.length || !authorizeReset()) return;
                addBulk.mutate({ eventId: event.id, names, confirmReset: locked }); setBulkNames("");
              }}>
                <h5>Incolla un elenco</h5>
                <label className="flabel" htmlFor="santa-bulk">Un nome per riga</label>
                <textarea className="ftext" id="santa-bulk" value={bulkNames} onChange={(e) => setBulkNames(e.target.value)} placeholder={"Luigi R.\nAnna B.\nMarco R."} rows={5} />
                <button className="savebtn" type="submit" disabled={addBulk.isPending || event.archived}>Aggiungi elenco</button>
                <small>I duplicati vengono ignorati. Per gli omonimi aggiungi un elemento distintivo; ogni persona conserva anche un ID univoco.</small>
              </form>
            </div>

            <div className="santa-admin-participants">
              {participants.map((participant) => (
                <article key={participant.id} className="santa-admin-person">
                  <div className="santa-admin-person-head">
                    <div><b>{participant.displayName}</b><small>ID {participant.id} · {participant.status === "approved" ? "Approvato" : "Da approvare"} · {participant.pinConfigured ? "PIN attivo" : "Nessun PIN"}</small></div>
                    <span className={participant.completedAt ? "done" : "waiting"}>{participant.completedAt ? "🟢 Completata" : "🟠 In attesa"}</span>
                  </div>
                  <div className="santa-admin-actions">
                    <button type="button" className="logoutbtn" disabled={event.archived} onClick={() => startEdit(participant)}>Modifica</button>
                    <button type="button" className="logoutbtn" disabled={event.archived} onClick={() => { setLinkId(linkId === participant.id ? null : participant.id); setEditingId(null); }}>Link / QR</button>
                    <button type="button" className="del" disabled={event.archived} aria-label={`Elimina ${participant.displayName}`} onClick={() => {
                      if (!window.confirm(`Eliminare ${participant.displayName}?`)) return;
                      if (!authorizeReset()) return;
                      deleteParticipant.mutate({ eventId: event.id, participantId: participant.id, confirmReset: locked });
                    }}>Elimina</button>
                  </div>
                  {editingId === participant.id && (
                    <form className="santa-admin-edit" onSubmit={(e) => {
                      e.preventDefault();
                      const identityChanged = editName !== participant.displayName || editStatus !== participant.status;
                      if (identityChanged && !authorizeReset()) return;
                      updateParticipant.mutate({
                        eventId: event.id, participantId: participant.id, displayName: editName, status: editStatus,
                        pin: removePin ? "" : editPin || undefined, confirmReset: identityChanged && locked,
                      });
                    }}>
                      <label className="flabel" htmlFor={`santa-name-${participant.id}`}>Nome visualizzato</label>
                      <input className="finput" id={`santa-name-${participant.id}`} value={editName} onChange={(e) => setEditName(e.target.value)} required />
                      <label className="flabel" htmlFor={`santa-status-${participant.id}`}>Stato iscrizione</label>
                      <select className="fselect" id={`santa-status-${participant.id}`} value={editStatus} onChange={(e) => setEditStatus(e.target.value as "pending" | "approved")}><option value="approved">Approvato</option><option value="pending">In attesa</option></select>
                      <label className="flabel" htmlFor={`santa-pin-${participant.id}`}>Nuovo PIN <small>lascia vuoto per mantenere quello attuale</small></label>
                      <input className="finput" id={`santa-pin-${participant.id}`} value={editPin} onChange={(e) => setEditPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" pattern="\d{4,8}" disabled={removePin} />
                      {participant.pinConfigured && <label className="santa-check"><input type="checkbox" checked={removePin} onChange={(e) => setRemovePin(e.target.checked)} /> Rimuovi il PIN attuale</label>}
                      <button className="savebtn" type="submit" disabled={updateParticipant.isPending}>Salva partecipante</button>
                    </form>
                  )}
                  {linkId === participant.id && <PersonalLink participant={participant} eventId={event.id} eventTitle={event.title} onChanged={refresh} />}
                </article>
              ))}
              {!participants.length && <p className="noevents">Nessun partecipante. Aggiungine almeno due prima dell’estrazione.</p>}
            </div>
          </section>

          <section className="formcard">
            <h4>Esclusioni tra persone</h4>
            <p className="sub">Una regola A→B impedisce che A faccia il regalo a B. Attiva “reciproca” per vietare anche B→A.</p>
            <form className="santa-admin-exclusion" onSubmit={(e) => {
              e.preventDefault(); if (!giverId || !receiverId || !authorizeReset()) return;
              addExclusion.mutate({ eventId: event.id, giverId: Number(giverId), receiverId: Number(receiverId), reciprocal, confirmReset: locked });
              setGiverId(""); setReceiverId("");
            }}>
              <select className="fselect" aria-label="Chi non deve regalare" value={giverId} onChange={(e) => setGiverId(e.target.value)} required><option value="">Chi regala…</option>{participants.filter((p) => p.status === "approved").map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
              <span aria-hidden="true">non deve regalare a</span>
              <select className="fselect" aria-label="Chi non deve ricevere" value={receiverId} onChange={(e) => setReceiverId(e.target.value)} required><option value="">Destinatario…</option>{participants.filter((p) => p.status === "approved").map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}</select>
              <label className="santa-check"><input type="checkbox" checked={reciprocal} onChange={(e) => setReciprocal(e.target.checked)} /> Reciproca</label>
              <button className="savebtn" type="submit" disabled={addExclusion.isPending || event.archived}>Aggiungi esclusione</button>
            </form>
            <div className="santa-admin-exclusions">
              {detail!.exclusions.map((exclusion) => <div key={exclusion.id}><span><b>{nameOf(exclusion.giverId)}</b> → non può regalare a <b>{nameOf(exclusion.receiverId)}</b></span><button type="button" className="del" disabled={event.archived} onClick={() => { if (authorizeReset()) deleteExclusion.mutate({ eventId: event.id, id: exclusion.id, confirmReset: locked }); }}>Elimina</button></div>)}
              {!detail!.exclusions.length && <p className="sub">Nessuna esclusione configurata.</p>}
            </div>
          </section>

          <section className="formcard">
            <h4>Bacheca dei desideri</h4>
            <p className="sub">Qui puoi leggere i messaggi pubblici ed eliminarli se qualcuno deve correggere il proprio. Non contengono informazioni sugli abbinamenti.</p>
            <div className="santa-admin-wishlist">
              {detail!.wishlist.map((entry) => (
                <article key={entry.id}>
                  <div><b>{entry.displayName}</b><p><strong>Cosa mi piace:</strong> {entry.likes}</p><p><strong>Cosa non posso ricevere:</strong> {entry.cannotReceive}</p></div>
                  <button type="button" className="del" disabled={event.archived} onClick={() => {
                    if (window.confirm(`Eliminare il messaggio di ${entry.displayName}? Potrà poi pubblicarlo di nuovo.`)) deleteWishlist.mutate({ eventId: event.id, id: entry.id });
                  }}>Elimina</button>
                </article>
              ))}
              {!detail!.wishlist.length && <p className="sub">Nessun messaggio pubblicato.</p>}
            </div>
          </section>

          <section className="formcard santa-admin-danger">
            <h4>Archiviazione e reset</h4>
            <p className="sub">Archiviare nasconde l’evento pubblico e conserva lo storico per le regole dell’edizione successiva. Il reset completo elimina partecipanti, esclusioni, abbinamenti, bacheca e avanzamento.</p>
            <div className="santa-admin-actions">
              <button type="button" className="logoutbtn" disabled={event.archived} onClick={() => { if (window.confirm("Archiviare questo evento? Non sarà più visibile pubblicamente.")) archive.mutate({ eventId: event.id }); }}>Archivia evento</button>
              <button type="button" className="del" disabled={event.archived} onClick={() => {
                if (!window.confirm("RESET COMPLETO: eliminare definitivamente partecipanti, regole e abbinamenti?")) return;
                const phrase = window.prompt("Seconda conferma: scrivi ELIMINA TUTTO per procedere.");
                if (phrase === "ELIMINA TUTTO") reset.mutate({ eventId: event.id, confirmationTitle: event.title, confirmationPhrase: "ELIMINA TUTTO" });
              }}>Reset completo</button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

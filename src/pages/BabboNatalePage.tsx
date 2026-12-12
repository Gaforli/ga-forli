import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { Confetti, GiftBox, SantaCountdown, Snowfall } from "@/components/SecretSantaVisuals";

type DrawStatus = "not_started" | "active" | "paused" | "completed";
interface EventView {
  id: number;
  title: string;
  exchangeAt: Date | null;
  budget: string;
  location: string;
  rules: string;
  drawStatus: DrawStatus;
  registrationOpen: boolean;
  selfSignup: boolean;
  requireApproval: boolean;
}
interface RevealData {
  recipientName: string;
  participantName: string;
  completed: boolean;
  event: EventView;
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (error: unknown) => error instanceof Error ? error.message : "Si è verificato un errore. Riprova.";

function EventDetails({ event }: { event: EventView }) {
  const formattedDate = event.exchangeAt
    ? new Intl.DateTimeFormat("it-IT", { dateStyle: "full", timeStyle: "short" }).format(new Date(event.exchangeAt))
    : "";
  if (!formattedDate && !event.budget && !event.location && !event.rules) return null;
  return (
    <section className="santa-details" aria-label="Dettagli dello scambio">
      {formattedDate && <div><span>Data dello scambio</span><b>{formattedDate}</b></div>}
      {event.budget && <div><span>Budget massimo</span><b>{event.budget}</b></div>}
      {event.location && <div><span>Luogo</span><b>{event.location}</b></div>}
      {event.rules && <div className="santa-rules"><span>Indicazioni e regole</span><p>{event.rules}</p></div>}
    </section>
  );
}

function Progress({ progress }: { progress: { total: number; completed: number; remaining: number; percent: number } }) {
  if (!progress.total) return null;
  return (
    <section className="santa-progress" aria-label="Avanzamento estrazioni">
      <div><span>{progress.completed} estrazioni effettuate</span><span>{progress.remaining} rimanenti</span></div>
      <div className="santa-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
        <i style={{ transform: `scaleX(${progress.percent / 100})` }} />
      </div>
      <small>{progress.percent}% completato · {progress.total} partecipanti</small>
    </section>
  );
}

function Celebration() {
  return (
    <div className="santa-celebration" role="status">
      <Confetti />
      <GiftBox opened />
      <h2>Missione compiuta!</h2>
      <p>Tutti i Babbi Natale Segreti sono pronti. Ora non resta che preparare i regali!</p>
    </div>
  );
}

function SelfSignup({ event }: { event: EventView }) {
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const signup = trpc.secretSanta.selfSignup.useMutation({
    onSuccess: (data) => { setMessage(data.message); setName(""); setPin(""); },
  });
  if (!event.selfSignup || !event.registrationOpen || event.drawStatus !== "not_started") return null;
  return (
    <form className="santa-signup" onSubmit={(e) => {
      e.preventDefault(); setMessage("");
      signup.mutate({ eventId: event.id, displayName: name, pin: pin || undefined });
    }}>
      <h2>Partecipa anche tu</h2>
      <p>Iscriviti prima dell’avvio dell’estrazione{event.requireApproval ? "; lo staff approverà la tua partecipazione" : ""}.</p>
      <label htmlFor="santa-signup-name">Nome visualizzato</label>
      <input id="santa-signup-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={160} placeholder="Es. Luigi R." />
      <label htmlFor="santa-signup-pin">PIN personale <small>facoltativo, 4–8 cifre</small></label>
      <input id="santa-signup-pin" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" pattern="\d{4,8}" autoComplete="new-password" />
      <button className="santa-primary" type="submit" disabled={signup.isPending}>{signup.isPending ? "Iscrizione…" : "Iscriviti"}</button>
      {(message || signup.error) && <p role="status" className={signup.error ? "santa-error" : "santa-success"}>{message || errorText(signup.error)}</p>}
    </form>
  );
}

function WishlistBoard({ event }: { event: EventView }) {
  const utils = trpc.useUtils();
  const wishlist = trpc.secretSanta.getWishlist.useQuery({ eventId: event.id }, { refetchOnWindowFocus: false });
  const [name, setName] = useState("");
  const [likes, setLikes] = useState("");
  const [cannotReceive, setCannotReceive] = useState("");
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState("");
  const publish = trpc.secretSanta.addWishlist.useMutation({
    onSuccess: async (data) => {
      setMessage(data.message); setName(""); setLikes(""); setCannotReceive(""); setPin("");
      await utils.secretSanta.getWishlist.invalidate({ eventId: event.id });
    },
  });
  return (
    <section className="santa-wishlist" aria-labelledby="santa-wishlist-title">
      <span className="santa-step">La bacheca dei partecipanti</span>
      <h2 id="santa-wishlist-title">Aiuta chi ti farà il regalo</h2>
      <p>Tocca un nome per aprire la sua scheda. Per pubblicare le tue indicazioni, seleziona il tuo nome dall’elenco.</p>
      <form onSubmit={(e) => {
        e.preventDefault(); setMessage("");
        publish.mutate({ eventId: event.id, displayName: name, likes, cannotReceive, pin });
      }}>
        <label htmlFor="santa-wish-name">Il tuo nome</label>
        <select id="santa-wish-name" value={name} onChange={(e) => setName(e.target.value)} required autoComplete="name">
          <option value="" disabled>Seleziona il tuo nome</option>
          {(wishlist.data ?? []).map((participant) => <option key={participant.id} value={participant.displayName}>{participant.displayName}</option>)}
        </select>
        <label htmlFor="santa-wish-likes">Cosa mi piace</label>
        <textarea id="santa-wish-likes" value={likes} onChange={(e) => setLikes(e.target.value)} required minLength={2} maxLength={1000} rows={3} placeholder="Es. libri gialli, cioccolato fondente, piante, musica…" />
        <label htmlFor="santa-wish-cannot">Cosa non posso ricevere</label>
        <textarea id="santa-wish-cannot" value={cannotReceive} onChange={(e) => setCannotReceive(e.target.value)} required minLength={2} maxLength={1000} rows={3} placeholder="Es. noci, lattosio, profumi… Se non hai limitazioni, scrivi «Nessuna»." />
        <label htmlFor="santa-wish-pin">PIN personale <small>solo se configurato</small></label>
        <input id="santa-wish-pin" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={8} autoComplete="off" />
        <small className="santa-wish-privacy">Il messaggio sarà visibile a tutti nella bacheca: scrivi soltanto le informazioni utili per il regalo.</small>
        <button className="santa-primary" type="submit" disabled={publish.isPending}>{publish.isPending ? "Pubblicazione…" : "Pubblica nella bacheca"}</button>
        {(message || publish.error) && <p role="status" className={publish.error ? "santa-error" : "santa-success"}>{message || errorText(publish.error)}</p>}
      </form>
      <div className="santa-wish-list" aria-live="polite">
        {wishlist.isLoading && <p>Caricamento della bacheca…</p>}
        {wishlist.error && <p className="santa-error" role="alert">Bacheca non disponibile. <button className="santa-text-button" onClick={() => wishlist.refetch()}>Riprova</button></p>}
        {wishlist.data?.map((entry) => (
          <details className="santa-wish-person" key={entry.id}>
            <summary>
              <span>{entry.displayName}</span>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </summary>
            <div className="santa-wish-card">
              {entry.likes !== null && entry.cannotReceive !== null ? <>
                <div><b>Cosa mi piace</b><p>{entry.likes}</p></div>
                <div className="santa-wish-avoid"><b>Cosa non posso ricevere</b><p>{entry.cannotReceive}</p></div>
              </> : <p className="santa-wish-empty">Questo partecipante non ha ancora pubblicato le sue indicazioni.</p>}
            </div>
          </details>
        ))}
        {wishlist.data && !wishlist.data.length && <p className="santa-wish-empty">Non ci sono ancora partecipanti approvati.</p>}
      </div>
    </section>
  );
}

function SharedExperience() {
  const utils = trpc.useUtils();
  const publicQuery = trpc.secretSanta.getPublic.useQuery(undefined, { refetchOnWindowFocus: false });
  const [recovery, setRecovery] = useState(false);
  const recoveryQuery = trpc.secretSanta.listRecovery.useQuery(
    { eventId: publicQuery.data?.event?.id ?? 0 },
    { enabled: recovery && Boolean(publicQuery.data?.event?.id) },
  );
  const [stage, setStage] = useState<"list" | "confirm" | "gift" | "result" | "handoff" | "celebrate">("list");
  const [selected, setSelected] = useState<{ id: number; displayName: string } | null>(null);
  const [pin, setPin] = useState("");
  const [opening, setOpening] = useState(false);
  const [result, setResult] = useState<RevealData | null>(null);
  const [error, setError] = useState("");
  const reveal = trpc.secretSanta.revealShared.useMutation();
  const acknowledge = trpc.secretSanta.acknowledgeShared.useMutation();
  const event = publicQuery.data?.event ?? null;
  const people = recovery ? (recoveryQuery.data ?? []) : (publicQuery.data?.participants ?? []);

  const clearTemporary = () => {
    setResult(null); setSelected(null); setPin(""); setOpening(false); setError("");
    reveal.reset();
    window.history.replaceState({ page: "babbo" }, "");
  };
  const choose = (person: { id: number; displayName: string }) => {
    setSelected(person); setPin(""); setError(""); setStage("confirm");
  };
  const openGift = async () => {
    if (!event || !selected || opening) return;
    setOpening(true); setError("");
    try {
      const [data] = await Promise.all([
        reveal.mutateAsync({ eventId: event.id, participantId: selected.id, pin, recovery }),
        wait(2800),
      ]);
      setResult(data); setStage("result");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setOpening(false);
    }
  };
  const memorize = async () => {
    if (!event || !selected || !result) return;
    const ids = { eventId: event.id, participantId: selected.id };
    clearTemporary();
    setStage("handoff");
    try {
      const progress = await acknowledge.mutateAsync(ids);
      await Promise.all([utils.secretSanta.getPublic.invalidate(), utils.secretSanta.listRecovery.invalidate()]);
      if (progress.allComplete) setStage("celebrate");
    } catch (err) {
      setError(`Nome nascosto. La conferma non è stata registrata: ${errorText(err)} Seleziona di nuovo il partecipante per completare.`);
    }
  };

  if (publicQuery.isLoading) return <div className="santa-loading" role="status">Sto preparando i pacchi regalo…</div>;
  if (publicQuery.error) return <div className="santa-error" role="alert">{errorText(publicQuery.error)}</div>;
  if (!event) return <div className="santa-empty"><GiftBox /><h2>Nessuno scambio disponibile</h2><p>Il Direttore GA non ha ancora pubblicato un evento.</p></div>;

  return (
    <>
      <EventDetails event={event} />
      <WishlistBoard event={event} />
      <SelfSignup event={event} />
      <Progress progress={publicQuery.data!.progress} />
      {event.drawStatus === "not_started" && <div className="santa-empty"><GiftBox /><h2>I regali sono ancora incartati</h2><p>L’estrazione non è ancora iniziata. Torna qui quando il Direttore GA l’avrà avviata.</p></div>}
      {event.drawStatus === "paused" && <div className="santa-empty"><h2>Estrazione sospesa</h2><p>Il Direttore GA la riprenderà a breve. Gli abbinamenti già assegnati restano invariati.</p></div>}
      {event.drawStatus === "completed" && stage === "list" && !recovery && (
        <><Celebration /><button className="santa-text-button" onClick={() => setRecovery(true)}>Recupera il mio abbinamento</button></>
      )}
      {(event.drawStatus === "active" || recovery || ["gift", "confirm", "result", "handoff", "celebrate"].includes(stage)) && (
        <div className="santa-flow">
          {stage === "list" && (
            <div className="santa-picker">
              <span className="santa-step">1 · Identità</span>
              <h2>{recovery ? "Recupera il tuo abbinamento" : "Chi sei?"}</h2>
              <p>{recovery ? "Seleziona il tuo nome: vedrai soltanto il destinatario che ti era già stato assegnato." : "Scegli il tuo nome tra chi deve ancora estrarre."}</p>
              <div className="santa-names">
                {people.map((person) => <button key={person.id} onClick={() => choose(person)}>{person.displayName}<span aria-hidden="true">→</span></button>)}
              </div>
              {!people.length && !recovery && event.drawStatus === "active" && <p role="status">Tutti i nomi sono stati completati. Aggiorno l’avanzamento…</p>}
              {!people.length && recovery && <p>Nessun abbinamento completato da recuperare.</p>}
              {event.drawStatus === "active" && (
                <button className="santa-text-button" onClick={() => { clearTemporary(); setRecovery(!recovery); setStage("list"); }}>
                  {recovery ? "← Torna a chi deve estrarre" : "Ho già estratto: recupera il mio abbinamento"}
                </button>
              )}
              {event.drawStatus === "completed" && recovery && (
                <button className="santa-text-button" onClick={() => { clearTemporary(); setRecovery(false); setStage("list"); }}>← Torna alla celebrazione</button>
              )}
            </div>
          )}
          {stage === "confirm" && selected && (
            <div className="santa-confirm">
              <span className="santa-step">2 · Conferma</span>
              <h2>Ciao {selected.displayName}!</h2>
              <p>{recovery ? "Conferma la tua identità per rivedere il tuo abbinamento originale." : "Sei pronto a scoprire a chi farai il regalo?"}</p>
              <label htmlFor="santa-shared-pin">PIN personale <small>solo se configurato</small></label>
              <input id="santa-shared-pin" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={8} autoComplete="off" />
              <button className="santa-primary" onClick={() => setStage("gift")}>Sì, sono io!</button>
              <button className="santa-secondary" onClick={() => { setSelected(null); setPin(""); setStage("list"); }}>Torna indietro</button>
            </div>
          )}
          {stage === "gift" && selected && (
            <div className="santa-open">
              <span className="santa-step">3 · La sorpresa</span>
              <h2>{recovery ? "Il tuo abbinamento è al sicuro" : `Ciao ${selected.displayName}!`}</h2>
              <p>{opening ? "Il fiocco si sta sciogliendo…" : "Tocca il regalo per scoprire il tuo abbinamento!"}</p>
              <GiftBox onOpen={openGift} opening={opening} disabled={reveal.isPending} />
              {error && <p className="santa-error" role="alert">{error}</p>}
              {!opening && <button className="santa-text-button" onClick={() => setStage("confirm")}>Torna indietro</button>}
            </div>
          )}
          {stage === "result" && result && (
            <div className="santa-result">
              <Confetti />
              <p>Quest'anno sarai il Babbo Natale Segreto di…</p>
              <h2>{result.recipientName}</h2>
              <strong>Shhh! Non dirlo a nessuno!</strong>
              <SantaCountdown exchangeAt={result.event.exchangeAt} />
              <button className="santa-primary" onClick={memorize}>Ho memorizzato il nome! 🎁</button>
            </div>
          )}
          {stage === "handoff" && (
            <div className="santa-handoff" role="status">
              <GiftBox opened />
              <h2>Perfetto!</h2>
              <p>Ora passa il telefono alla prossima persona.</p>
              {error && <p className="santa-error">{error}</p>}
              <button className="santa-primary" onClick={() => { clearTemporary(); setRecovery(false); setStage("list"); publicQuery.refetch(); }}>Prossimo partecipante</button>
            </div>
          )}
          {stage === "celebrate" && <Celebration />}
        </div>
      )}
    </>
  );
}

function PersonalExperience({ token }: { token: string }) {
  const personal = trpc.secretSanta.getPersonal.useQuery({ token }, { retry: false, refetchOnWindowFocus: false });
  const [stage, setStage] = useState<"gift" | "result" | "done">("gift");
  const [pin, setPin] = useState("");
  const [result, setResult] = useState<RevealData | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const reveal = trpc.secretSanta.revealPersonal.useMutation();
  const acknowledge = trpc.secretSanta.acknowledgePersonal.useMutation();
  const data = personal.data;

  useEffect(() => {
    if (data?.hasDrawn) setStage("done");
  }, [data?.hasDrawn]);

  const open = async () => {
    if (opening) return;
    setOpening(true); setError("");
    try {
      const [response] = await Promise.all([reveal.mutateAsync({ token, pin }), wait(2800)]);
      setResult(response); setStage("result");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setOpening(false);
    }
  };
  const recordCompletion = async () => {
    try { await acknowledge.mutateAsync({ token }); setError(""); }
    catch { setError("Nome nascosto. La conferma non è stata registrata: controlla la connessione e riprova."); }
  };
  const memorize = async () => {
    setResult(null); setPin(""); reveal.reset(); setStage("done");
    await recordCompletion();
  };

  if (personal.isLoading) return <div className="santa-loading" role="status">Sto cercando il tuo regalo…</div>;
  if (personal.error) return <div className="santa-empty" role="alert"><h2>Connessione non disponibile</h2><p>Non è stato possibile verificare il link. Controlla la connessione e riprova.</p><button className="santa-primary" onClick={() => personal.refetch()}>Riprova</button></div>;
  if (!data) return <div className="santa-empty"><h2>Link non valido</h2><p>Questo link personale non esiste, è stato revocato oppure l’evento è stato archiviato.</p></div>;
  return (
    <div className="santa-personal">
      <div className="santa-personal-hello">
        <span>Link personale</span>
        <h2>Ciao {data.participantName}!</h2>
        <p>Il destinatario del tuo regalo è in fondo alla pagina!</p>
        <button
          type="button"
          className="santa-scroll-bottom"
          aria-label="Vai al destinatario del regalo, in fondo alla pagina"
          title="Vai in fondo alla pagina"
          onClick={() => document.getElementById("santa-destinatario")?.scrollIntoView({
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
            block: "start",
          })}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v15M5 12l7 7 7-7" /></svg>
        </button>
      </div>
      <EventDetails event={data.event} />
      <WishlistBoard event={data.event} />
      {stage === "gift" && (
        <div className="santa-open" id="santa-destinatario">
          <p>{data.hasDrawn ? "Per rivedere lo stesso abbinamento, conferma la tua identità e tocca di nuovo il pacco." : "Tocca il regalo per scoprire il tuo abbinamento!"}</p>
          {data.requiresPin && <>
            <label htmlFor="santa-personal-pin">Il tuo PIN personale</label>
            <input id="santa-personal-pin" type="password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={8} autoComplete="off" />
          </>}
          <GiftBox onOpen={open} opening={opening} disabled={reveal.isPending} />
          {opening && <p role="status">Qualche secondo di suspense…</p>}
          {error && <p className="santa-error" role="alert">{error}</p>}
        </div>
      )}
      {stage === "result" && result && (
        <div className="santa-result" id="santa-destinatario">
          <Confetti />
          <p>Quest'anno sarai il Babbo Natale Segreto di…</p>
          <h2>{result.recipientName}</h2>
          <strong>Shhh! Non dirlo a nessuno!</strong>
          <SantaCountdown exchangeAt={result.event.exchangeAt} />
          <button className="santa-primary" onClick={memorize}>Ho memorizzato il nome! 🎁</button>
        </div>
      )}
      {stage === "done" && (
        <div className="santa-done" id="santa-destinatario">
          <GiftBox opened />
          <SantaCountdown exchangeAt={data.event.exchangeAt} />
          <blockquote>Il regalo più bello è il pensiero che c'è dietro.</blockquote>
          <button className="santa-primary" onClick={() => { setPin(""); setError(""); setStage("gift"); }}>Ricordami chi ho estratto</button>
          {error && <div className="santa-error" role="alert"><p>{error}</p><button className="santa-secondary" disabled={acknowledge.isPending} onClick={recordCompletion}>Riprova la conferma</button></div>}
          <p>Per privacy il nome resta nascosto finché non confermi nuovamente la tua identità.</p>
        </div>
      )}
    </div>
  );
}

export default function BabboNatalePage() {
  const token = useMemo(() => {
    const match = window.location.hash.match(/^#babbo=([A-Za-z0-9_-]+)$/);
    return match?.[1] ?? "";
  }, []);
  return (
    <div className="santa-page">
      <Snowfall />
      <div className="santa-content">
        <header className="santa-hero">
          <span className="santa-mark" aria-hidden="true">GA FORLÌ · NATALE</span>
          <h1>Babbo Natale Segreto</h1>
          <p>Un piccolo regalo, una grande sorpresa. Scopri a chi renderai speciale questo Natale!</p>
        </header>
        {token ? <PersonalExperience token={token} /> : <SharedExperience />}
        <footer className="santa-footer">Un pensiero alla volta, il Natale diventa condivisione.</footer>
      </div>
    </div>
  );
}

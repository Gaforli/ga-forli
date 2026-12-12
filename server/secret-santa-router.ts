import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { createRouter, publicQuery, adminQuery } from "./middleware";
import { getDb } from "./queries/connection";
import {
  secretSantaEvents,
  secretSantaParticipants,
  secretSantaAssignments,
  secretSantaExclusions,
  secretSantaWishlist,
} from "../db/schema";
import {
  generateSantaAssignments,
  type SantaConstraints,
} from "./secret-santa-algorithm";

type Db = Pick<ReturnType<typeof getDb>, "select" | "insert" | "update" | "delete">;
type SantaEventRow = typeof secretSantaEvents.$inferSelect;
type SantaParticipantRow = typeof secretSantaParticipants.$inferSelect;

const pinSchema = z.string().regex(/^\d{4,8}$/, "Il PIN deve contenere da 4 a 8 cifre").or(z.literal("")).optional();
const isoDateSchema = z.string().max(40).nullable().refine((value) => !value || !Number.isNaN(Date.parse(value)), "Data non valida");
const eventFields = {
  title: z.string().trim().min(2).max(160),
  exchangeAt: isoDateSchema,
  budget: z.string().trim().max(80).default(""),
  location: z.string().trim().max(255).default(""),
  rules: z.string().trim().max(5000).default(""),
  registrationOpen: z.boolean().default(false),
  selfSignup: z.boolean().default(false),
  requireApproval: z.boolean().default(true),
  avoidReciprocal: z.boolean().default(false),
  previousEventId: z.number().int().positive().nullable().default(null),
  showOnHome: z.boolean().default(true),
};
const eventInput = z.object(eventFields);
const idInput = z.object({ eventId: z.number().int().positive() });
const resetInput = z.object({ confirmReset: z.boolean().default(false) });

function normalizeName(name: string): string {
  return name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("it").replace(/\s+/g, " ").trim();
}
function newToken(): string { return randomBytes(32).toString("base64url"); }
function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(pin, salt, 64).toString("hex")}`;
}
function verifyPin(pin: string, stored: string): boolean {
  const [kind, salt, digest] = stored.split("$");
  if (kind !== "scrypt" || !salt || !digest) return false;
  const expected = Buffer.from(digest, "hex");
  const actual = scryptSync(pin, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
function asDate(value: string | null): Date | null { return value ? new Date(value) : null; }
function publicEvent(event: SantaEventRow) {
  return {
    id: event.id,
    title: event.title,
    exchangeAt: event.exchangeAt,
    budget: event.budget,
    location: event.location,
    rules: event.rules,
    drawStatus: event.drawStatus,
    registrationOpen: Boolean(event.registrationOpen),
    selfSignup: Boolean(event.selfSignup),
    requireApproval: Boolean(event.requireApproval),
  };
}
function fail(code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN", message: string): never {
  throw new TRPCError({ code, message });
}
async function lockedEvent(tx: unknown, eventId: number): Promise<SantaEventRow> {
  const database = tx as Db;
  const [event] = await database.select().from(secretSantaEvents).where(eq(secretSantaEvents.id, eventId)).for("update").limit(1);
  if (!event) fail("NOT_FOUND", "Evento non trovato.");
  if (event.archived) fail("CONFLICT", "L'evento è archiviato e non può essere modificato.");
  return event;
}
async function resetDraw(tx: unknown, eventId: number) {
  const database = tx as Db;
  await database.delete(secretSantaAssignments).where(eq(secretSantaAssignments.eventId, eventId));
  await database.update(secretSantaParticipants).set({ drawnAt: null, completedAt: null }).where(eq(secretSantaParticipants.eventId, eventId));
  await database.update(secretSantaEvents).set({ drawStatus: "not_started", startedAt: null }).where(eq(secretSantaEvents.id, eventId));
}
function requireResetIfStarted(event: SantaEventRow, confirmReset: boolean) {
  if (event.drawStatus !== "not_started" && !confirmReset) {
    fail("CONFLICT", "L'elenco è bloccato dopo l'avvio. Per modificarlo devi autorizzare esplicitamente l'annullamento di tutti gli abbinamenti precedenti.");
  }
}
async function getConstraints(
  db: Db,
  event: SantaEventRow,
): Promise<SantaConstraints> {
  const exclusions = await db.select().from(secretSantaExclusions).where(eq(secretSantaExclusions.eventId, event.id));
  const previousPairs: Array<[string, string]> = [];
  if (event.previousEventId) {
    const previousParticipants = await db.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.eventId, event.previousEventId));
    const previousAssignments = await db.select().from(secretSantaAssignments).where(eq(secretSantaAssignments.eventId, event.previousEventId));
    const names = new Map(previousParticipants.map((p) => [p.id, p.normalizedName]));
    for (const pair of previousAssignments) {
      const giver = names.get(pair.giverId);
      const receiver = names.get(pair.receiverId);
      if (giver && receiver) previousPairs.push([giver, receiver]);
    }
  }
  return {
    exclusions: exclusions.map((row) => [row.giverId, row.excludedReceiverId]),
    avoidReciprocal: Boolean(event.avoidReciprocal),
    previousPairs,
  };
}
async function progressFor(db: Db, eventId: number) {
  const participants = await db.select().from(secretSantaParticipants).where(and(eq(secretSantaParticipants.eventId, eventId), eq(secretSantaParticipants.status, "approved")));
  const completed = participants.filter((p) => p.completedAt).length;
  return { total: participants.length, completed, remaining: participants.length - completed, percent: participants.length ? Math.round(completed / participants.length * 100) : 0 };
}
async function wishlistFor(db: Db, eventId: number) {
  return db.select({
    id: secretSantaWishlist.id,
    displayName: secretSantaParticipants.displayName,
    likes: secretSantaWishlist.likes,
    cannotReceive: secretSantaWishlist.cannotReceive,
    createdAt: secretSantaWishlist.createdAt,
  }).from(secretSantaWishlist)
    .innerJoin(secretSantaParticipants, eq(secretSantaParticipants.id, secretSantaWishlist.participantId))
    .where(and(eq(secretSantaWishlist.eventId, eventId), eq(secretSantaParticipants.status, "approved")))
    .orderBy(desc(secretSantaWishlist.createdAt), desc(secretSantaWishlist.id));
}
async function publicWishlistFor(db: Db, eventId: number) {
  return db.select({
    id: secretSantaParticipants.id,
    displayName: secretSantaParticipants.displayName,
    likes: secretSantaWishlist.likes,
    cannotReceive: secretSantaWishlist.cannotReceive,
    createdAt: secretSantaWishlist.createdAt,
  }).from(secretSantaParticipants)
    .leftJoin(secretSantaWishlist, and(
      eq(secretSantaWishlist.participantId, secretSantaParticipants.id),
      eq(secretSantaWishlist.eventId, eventId),
    ))
    .where(and(
      eq(secretSantaParticipants.eventId, eventId),
      eq(secretSantaParticipants.status, "approved"),
    ))
    .orderBy(asc(secretSantaParticipants.displayName), asc(secretSantaParticipants.id));
}
async function latestPublicEvent(db: Db) {
  const [event] = await db.select().from(secretSantaEvents).where(eq(secretSantaEvents.archived, 0)).orderBy(desc(secretSantaEvents.createdAt), desc(secretSantaEvents.id)).limit(1);
  return event;
}

const revealInput = z.object({
  eventId: z.number().int().positive(),
  participantId: z.number().int().positive(),
  pin: z.string().max(8).default(""),
  recovery: z.boolean().default(false),
});
const personalRevealInput = z.object({ token: z.string().min(20).max(80), pin: z.string().max(8).default("") });
const acknowledgeInput = z.object({ eventId: z.number().int().positive(), participantId: z.number().int().positive() });

async function revealShared(input: z.infer<typeof revealInput>) {
  const db = getDb();
  const result = await db.transaction(async (tx) => {
    const event = await lockedEvent(tx, input.eventId);
    const canRecover = input.recovery && (event.drawStatus === "active" || event.drawStatus === "completed");
    if (event.drawStatus !== "active" && !canRecover) return { error: "L'estrazione non è attiva in questo momento." } as const;
    const database = tx as Db;
    const [participant] = await database.select().from(secretSantaParticipants)
      .where(and(eq(secretSantaParticipants.id, input.participantId), eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.status, "approved")))
      .for("update").limit(1);
    if (!participant) return { error: "Partecipante non trovato." } as const;
    if (!input.recovery && participant.completedAt) return { error: "Hai già completato l'estrazione. Usa il recupero del tuo abbinamento." } as const;
    const pinError = await checkParticipantPin(database, participant, input.pin);
    if (pinError) return pinError;
    return readOwnAssignment(database, event, participant);
  });
  if ("error" in result) {
    const message = result.error ?? "Operazione non disponibile.";
    fail(message.includes("PIN") ? "FORBIDDEN" : "CONFLICT", message);
  }
  return result;
}

async function revealPersonal(input: z.infer<typeof personalRevealInput>) {
  const db = getDb();
  const [preview] = await db.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.accessToken, input.token)).limit(1);
  if (!preview) fail("NOT_FOUND", "Questo link personale non è valido o è stato revocato.");
  const result = await db.transaction(async (tx) => {
    const event = await lockedEvent(tx, preview.eventId);
    if (event.drawStatus !== "active" && event.drawStatus !== "completed") return { error: "L'estrazione non è attiva in questo momento." } as const;
    const database = tx as Db;
    const [participant] = await database.select().from(secretSantaParticipants)
      .where(and(eq(secretSantaParticipants.id, preview.id), eq(secretSantaParticipants.accessToken, input.token)))
      .for("update").limit(1);
    if (!participant) return { error: "Questo link personale non è più valido." } as const;
    const pinError = await checkParticipantPin(database, participant, input.pin);
    if (pinError) return pinError;
    return readOwnAssignment(database, event, participant);
  });
  if ("error" in result) {
    const message = result.error ?? "Operazione non disponibile.";
    fail(message.includes("PIN") ? "FORBIDDEN" : "CONFLICT", message);
  }
  return result;
}

async function checkParticipantPin(db: Db, participant: SantaParticipantRow, pin: string) {
  const now = new Date();
  if (participant.pinLockedUntil && participant.pinLockedUntil > now) {
    const seconds = Math.max(1, Math.ceil((participant.pinLockedUntil.getTime() - now.getTime()) / 1000));
    return { error: `PIN temporaneamente bloccato. Riprova tra ${seconds} secondi.` } as const;
  }
  if (participant.pinHash && !verifyPin(pin, participant.pinHash)) {
    const attempts = participant.pinFailedAttempts + 1;
    const locked = attempts >= 5;
    await db.update(secretSantaParticipants).set({
      pinFailedAttempts: locked ? 0 : attempts,
      pinLockedUntil: locked ? new Date(Date.now() + 60_000) : null,
    }).where(eq(secretSantaParticipants.id, participant.id));
    return { error: locked ? "PIN non corretto. Troppi tentativi: attendi 60 secondi." : `PIN non corretto. Tentativi rimanenti: ${5 - attempts}.` } as const;
  }
  if (participant.pinFailedAttempts || participant.pinLockedUntil) {
    await db.update(secretSantaParticipants).set({ pinFailedAttempts: 0, pinLockedUntil: null }).where(eq(secretSantaParticipants.id, participant.id));
  }
  return null;
}

async function readOwnAssignment(db: Db, event: SantaEventRow, participant: SantaParticipantRow) {
  const [assignment] = await db.select().from(secretSantaAssignments)
    .where(and(eq(secretSantaAssignments.eventId, event.id), eq(secretSantaAssignments.giverId, participant.id))).limit(1);
  if (!assignment) return { error: "Abbinamento non disponibile. Contatta il Direttore GA." } as const;
  const [receiver] = await db.select({ id: secretSantaParticipants.id, displayName: secretSantaParticipants.displayName })
    .from(secretSantaParticipants).where(eq(secretSantaParticipants.id, assignment.receiverId)).limit(1);
  if (!receiver) return { error: "Destinatario non disponibile. Contatta il Direttore GA." } as const;
  if (!participant.drawnAt) {
    await db.update(secretSantaParticipants).set({ drawnAt: new Date() }).where(eq(secretSantaParticipants.id, participant.id));
  }
  return {
    recipientName: receiver.displayName,
    participantName: participant.displayName,
    completed: Boolean(participant.completedAt),
    event: publicEvent(event),
  } as const;
}

async function acknowledgeShared(input: z.infer<typeof acknowledgeInput>) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const event = await lockedEvent(tx, input.eventId);
    const database = tx as Db;
    const [participant] = await database.select().from(secretSantaParticipants)
      .where(and(eq(secretSantaParticipants.id, input.participantId), eq(secretSantaParticipants.eventId, event.id)))
      .for("update").limit(1);
    if (!participant || !participant.drawnAt) fail("CONFLICT", "Prima devi scoprire il tuo abbinamento.");
    if (!participant.completedAt) {
      await database.update(secretSantaParticipants).set({ completedAt: new Date() }).where(eq(secretSantaParticipants.id, participant.id));
    }
    const progress = await progressFor(database, event.id);
    if (progress.total > 0 && progress.completed === progress.total && event.drawStatus !== "completed") {
      await database.update(secretSantaEvents).set({ drawStatus: "completed" }).where(eq(secretSantaEvents.id, event.id));
    }
    return { ...progress, allComplete: progress.total > 0 && progress.completed === progress.total };
  });
}

export const secretSantaRouter = createRouter({
  getPublic: publicQuery.query(async () => {
    const db = getDb();
    const event = await latestPublicEvent(db);
    if (!event) return { event: null, participants: [], progress: { total: 0, completed: 0, remaining: 0, percent: 0 } };
    const participants = event.drawStatus === "active"
      ? await db.select({ id: secretSantaParticipants.id, displayName: secretSantaParticipants.displayName })
        .from(secretSantaParticipants)
        .where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.status, "approved"), sql`${secretSantaParticipants.completedAt} is null`))
        .orderBy(asc(secretSantaParticipants.displayName), asc(secretSantaParticipants.id))
      : [];
    return { event: publicEvent(event), participants, progress: await progressFor(db, event.id) };
  }),

  getHome: publicQuery.query(async () => {
    const event = await latestPublicEvent(getDb());
    // Nascondere l'evento corrente non deve far ricomparire una vecchia edizione.
    return event?.showOnHome ? { event: publicEvent(event) } : { event: null };
  }),

  getWishlist: publicQuery.input(idInput).query(async ({ input }) => {
    const db = getDb();
    const [event] = await db.select({ id: secretSantaEvents.id }).from(secretSantaEvents)
      .where(and(eq(secretSantaEvents.id, input.eventId), eq(secretSantaEvents.archived, 0))).limit(1);
    return event ? publicWishlistFor(db, event.id) : [];
  }),

  listRecovery: publicQuery.input(idInput).query(async ({ input }) => {
    const db = getDb();
    const [event] = await db.select().from(secretSantaEvents).where(and(eq(secretSantaEvents.id, input.eventId), eq(secretSantaEvents.archived, 0))).limit(1);
    if (!event || (event.drawStatus !== "active" && event.drawStatus !== "completed")) return [];
    return db.select({ id: secretSantaParticipants.id, displayName: secretSantaParticipants.displayName })
      .from(secretSantaParticipants)
      .where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.status, "approved"), sql`${secretSantaParticipants.completedAt} is not null`))
      .orderBy(asc(secretSantaParticipants.displayName), asc(secretSantaParticipants.id));
  }),

  getPersonal: publicQuery.input(z.object({ token: z.string().min(20).max(80) })).query(async ({ input }) => {
    const db = getDb();
    const [participant] = await db.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.accessToken, input.token)).limit(1);
    if (!participant) return null;
    const [event] = await db.select().from(secretSantaEvents).where(and(eq(secretSantaEvents.id, participant.eventId), eq(secretSantaEvents.archived, 0))).limit(1);
    if (!event) return null;
    return {
      participantName: participant.displayName,
      requiresPin: Boolean(participant.pinHash),
      hasDrawn: Boolean(participant.drawnAt),
      completed: Boolean(participant.completedAt),
      event: publicEvent(event),
    };
  }),

  selfSignup: publicQuery.input(z.object({
    eventId: z.number().int().positive(),
    displayName: z.string().trim().min(2).max(160),
    pin: pinSchema,
  })).mutation(async ({ input }) => {
    const db = getDb();
    return db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      if (!event.selfSignup || !event.registrationOpen || event.drawStatus !== "not_started") {
        fail("CONFLICT", "Le iscrizioni autonome non sono aperte.");
      }
      const database = tx as Db;
      const normalizedName = normalizeName(input.displayName);
      const [duplicate] = await database.select({ id: secretSantaParticipants.id }).from(secretSantaParticipants)
        .where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.normalizedName, normalizedName))).limit(1);
      if (duplicate) fail("CONFLICT", "Questo nome è già presente. Se sei un omonimo, aggiungi un elemento distintivo.");
      const status = event.requireApproval ? "pending" : "approved";
      await database.insert(secretSantaParticipants).values({
        eventId: event.id,
        displayName: input.displayName.trim(),
        normalizedName,
        status,
        accessToken: newToken(),
        pinHash: input.pin ? hashPin(input.pin) : null,
      });
      return { status, message: status === "pending" ? "Iscrizione inviata: attendi l'approvazione dello staff." : "Iscrizione completata. Ti aspettiamo per l'estrazione!" };
    });
  }),

  addWishlist: publicQuery.input(z.object({
    eventId: z.number().int().positive(),
    displayName: z.string().trim().min(2).max(160),
    likes: z.string().trim().min(2).max(1000),
    cannotReceive: z.string().trim().min(2).max(1000),
    pin: z.string().max(8).default(""),
  })).mutation(async ({ input }) => {
    const db = getDb();
    const result = await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      const database = tx as Db;
      const normalizedName = normalizeName(input.displayName);
      const [participant] = await database.select().from(secretSantaParticipants)
        .where(and(
          eq(secretSantaParticipants.eventId, event.id),
          eq(secretSantaParticipants.normalizedName, normalizedName),
          eq(secretSantaParticipants.status, "approved"),
        )).for("update").limit(1);
      if (!participant) return { error: "Nome non trovato tra i partecipanti approvati: usa lo stesso nome indicato dal Direttore GA." } as const;
      const pinError = await checkParticipantPin(database, participant, input.pin);
      if (pinError) return pinError;
      const [duplicate] = await database.select({ id: secretSantaWishlist.id }).from(secretSantaWishlist)
        .where(and(eq(secretSantaWishlist.eventId, event.id), eq(secretSantaWishlist.participantId, participant.id))).limit(1);
      if (duplicate) return { error: "Hai già pubblicato un messaggio. Per correggerlo, chiedi al Direttore GA di eliminarlo e poi invialo di nuovo." } as const;
      await database.insert(secretSantaWishlist).values({
        eventId: event.id,
        participantId: participant.id,
        likes: input.likes.trim(),
        cannotReceive: input.cannotReceive.trim(),
      });
      return { ok: true } as const;
    });
    if ("error" in result) {
      const message = result.error ?? "Pubblicazione non disponibile.";
      fail(message.includes("PIN") ? "FORBIDDEN" : "CONFLICT", message);
    }
    return { message: "Messaggio pubblicato nella bacheca!" };
  }),

  revealShared: publicQuery.input(revealInput).mutation(({ input }) => revealShared(input)),
  acknowledgeShared: publicQuery.input(acknowledgeInput).mutation(({ input }) => acknowledgeShared(input)),
  revealPersonal: publicQuery.input(personalRevealInput).mutation(({ input }) => revealPersonal(input)),
  acknowledgePersonal: publicQuery.input(personalRevealInput.pick({ token: true })).mutation(async ({ input }) => {
    const db = getDb();
    const [participant] = await db.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.accessToken, input.token)).limit(1);
    if (!participant) fail("NOT_FOUND", "Link personale non valido o revocato.");
    return acknowledgeShared({ eventId: participant.eventId, participantId: participant.id });
  }),

  listEvents: adminQuery.query(async () => {
    const db = getDb();
    const events = await db.select().from(secretSantaEvents).orderBy(desc(secretSantaEvents.createdAt), desc(secretSantaEvents.id));
    const participants = await db.select().from(secretSantaParticipants).where(inArray(secretSantaParticipants.eventId, events.length ? events.map((e) => e.id) : [-1]));
    return events.map((event) => {
      const own = participants.filter((p) => p.eventId === event.id);
      const approved = own.filter((p) => p.status === "approved");
      const completed = approved.filter((p) => p.completedAt).length;
      return {
        ...publicEvent(event),
        archived: Boolean(event.archived),
        avoidReciprocal: Boolean(event.avoidReciprocal),
        previousEventId: event.previousEventId,
        showOnHome: Boolean(event.showOnHome),
        createdAt: event.createdAt,
        participantCount: own.length,
        pendingCount: own.filter((p) => p.status === "pending").length,
        progress: { total: approved.length, completed, remaining: approved.length - completed, percent: approved.length ? Math.round(completed / approved.length * 100) : 0 },
      };
    });
  }),

  getEvent: adminQuery.input(idInput).query(async ({ input }) => {
    const db = getDb();
    const [event] = await db.select().from(secretSantaEvents).where(eq(secretSantaEvents.id, input.eventId)).limit(1);
    if (!event) fail("NOT_FOUND", "Evento non trovato.");
    const participants = await db.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.eventId, event.id)).orderBy(asc(secretSantaParticipants.displayName), asc(secretSantaParticipants.id));
    const exclusions = await db.select().from(secretSantaExclusions).where(eq(secretSantaExclusions.eventId, event.id)).orderBy(asc(secretSantaExclusions.id));
    const wishlist = await wishlistFor(db, event.id);
    return {
      event: {
        ...publicEvent(event), archived: Boolean(event.archived), avoidReciprocal: Boolean(event.avoidReciprocal),
        previousEventId: event.previousEventId, showOnHome: Boolean(event.showOnHome), startedAt: event.startedAt,
      },
      participants: participants.map((p) => ({
        id: p.id, displayName: p.displayName, status: p.status, accessToken: p.accessToken,
        pinConfigured: Boolean(p.pinHash), drawnAt: p.drawnAt, completedAt: p.completedAt,
      })),
      exclusions: exclusions.map((x) => ({ id: x.id, giverId: x.giverId, receiverId: x.excludedReceiverId })),
      wishlist,
      progress: await progressFor(db, event.id),
    };
  }),

  createEvent: adminQuery.input(eventInput).mutation(async ({ input }) => {
    const db = getDb();
    await db.insert(secretSantaEvents).values({
      title: input.title, exchangeAt: asDate(input.exchangeAt), budget: input.budget, location: input.location,
      rules: input.rules, registrationOpen: input.registrationOpen ? 1 : 0, selfSignup: input.selfSignup ? 1 : 0,
      requireApproval: input.requireApproval ? 1 : 0, avoidReciprocal: input.avoidReciprocal ? 1 : 0,
      previousEventId: input.previousEventId, showOnHome: input.showOnHome ? 1 : 0,
    });
    return { ok: true };
  }),

  updateEvent: adminQuery.input(z.object({ eventId: z.number().int().positive(), ...eventFields, ...resetInput.shape })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      const rulesChanged = Boolean(event.avoidReciprocal) !== input.avoidReciprocal || event.previousEventId !== input.previousEventId;
      if (rulesChanged) requireResetIfStarted(event, input.confirmReset);
      const database = tx as Db;
      if (rulesChanged && event.drawStatus !== "not_started") await resetDraw(database, event.id);
      await database.update(secretSantaEvents).set({
        title: input.title, exchangeAt: asDate(input.exchangeAt), budget: input.budget, location: input.location,
        rules: input.rules, registrationOpen: input.registrationOpen ? 1 : 0, selfSignup: input.selfSignup ? 1 : 0,
        requireApproval: input.requireApproval ? 1 : 0, avoidReciprocal: input.avoidReciprocal ? 1 : 0,
        previousEventId: input.previousEventId, showOnHome: input.showOnHome ? 1 : 0,
      }).where(eq(secretSantaEvents.id, event.id));
    });
    return { ok: true };
  }),

  addParticipant: adminQuery.input(z.object({
    eventId: z.number().int().positive(), displayName: z.string().trim().min(2).max(160), pin: pinSchema, ...resetInput.shape,
  })).mutation(async ({ input }) => {
    const db = getDb();
    return db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      requireResetIfStarted(event, input.confirmReset);
      const database = tx as Db;
      if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
      const normalizedName = normalizeName(input.displayName);
      const [duplicate] = await database.select({ id: secretSantaParticipants.id }).from(secretSantaParticipants)
        .where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.normalizedName, normalizedName))).limit(1);
      if (duplicate) fail("CONFLICT", "Nome già presente: per gli omonimi usa un nome visualizzato distinguibile, per esempio «Marco R.».");
      await database.insert(secretSantaParticipants).values({
        eventId: event.id, displayName: input.displayName.trim(), normalizedName, accessToken: newToken(),
        pinHash: input.pin ? hashPin(input.pin) : null, status: "approved",
      });
      return { ok: true };
    });
  }),

  addParticipantsBulk: adminQuery.input(z.object({
    eventId: z.number().int().positive(), names: z.array(z.string().trim().min(2).max(160)).min(1).max(100), ...resetInput.shape,
  })).mutation(async ({ input }) => {
    const db = getDb();
    return db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      const database = tx as Db;
      const existing = await database.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.eventId, event.id));
      const seen = new Set(existing.map((p) => p.normalizedName));
      const duplicates: string[] = [];
      const toAdd = input.names.filter((name) => {
        const normalized = normalizeName(name);
        if (seen.has(normalized)) { duplicates.push(name); return false; }
        seen.add(normalized);
        return true;
      });
      if (toAdd.length) {
        requireResetIfStarted(event, input.confirmReset);
        if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
        await database.insert(secretSantaParticipants).values(toAdd.map((name) => ({
          eventId: event.id, displayName: name.trim(), normalizedName: normalizeName(name), accessToken: newToken(), status: "approved" as const,
        })));
      }
      return { added: toAdd.length, duplicates };
    });
  }),

  updateParticipant: adminQuery.input(z.object({
    eventId: z.number().int().positive(), participantId: z.number().int().positive(),
    displayName: z.string().trim().min(2).max(160), status: z.enum(["pending", "approved"]),
    pin: pinSchema, ...resetInput.shape,
  })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      const database = tx as Db;
      const [participant] = await database.select().from(secretSantaParticipants)
        .where(and(eq(secretSantaParticipants.id, input.participantId), eq(secretSantaParticipants.eventId, event.id))).for("update").limit(1);
      if (!participant) fail("NOT_FOUND", "Partecipante non trovato.");
      const normalizedName = normalizeName(input.displayName);
      const identityChanged = participant.normalizedName !== normalizedName || participant.status !== input.status;
      if (identityChanged) {
        requireResetIfStarted(event, input.confirmReset);
        if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
        const [duplicate] = await database.select({ id: secretSantaParticipants.id }).from(secretSantaParticipants)
          .where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.normalizedName, normalizedName))).limit(1);
        if (duplicate && duplicate.id !== participant.id) fail("CONFLICT", "Esiste già un partecipante con questo nome.");
      }
      await database.update(secretSantaParticipants).set({
        displayName: input.displayName.trim(), normalizedName, status: input.status,
        ...(input.pin !== undefined ? { pinHash: input.pin ? hashPin(input.pin) : null, pinFailedAttempts: 0, pinLockedUntil: null } : {}),
      }).where(eq(secretSantaParticipants.id, participant.id));
    });
    return { ok: true };
  }),

  deleteParticipant: adminQuery.input(z.object({
    eventId: z.number().int().positive(), participantId: z.number().int().positive(), ...resetInput.shape,
  })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      requireResetIfStarted(event, input.confirmReset);
      const database = tx as Db;
      if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
      await database.delete(secretSantaExclusions).where(and(
        eq(secretSantaExclusions.eventId, event.id),
        or(eq(secretSantaExclusions.giverId, input.participantId), eq(secretSantaExclusions.excludedReceiverId, input.participantId)),
      ));
      await database.delete(secretSantaParticipants).where(and(eq(secretSantaParticipants.id, input.participantId), eq(secretSantaParticipants.eventId, event.id)));
    });
    return { ok: true };
  }),

  regenerateToken: adminQuery.input(z.object({ eventId: z.number().int().positive(), participantId: z.number().int().positive() })).mutation(async ({ input }) => {
    const db = getDb();
    const accessToken = newToken();
    await db.update(secretSantaParticipants).set({ accessToken }).where(and(
      eq(secretSantaParticipants.id, input.participantId), eq(secretSantaParticipants.eventId, input.eventId),
    ));
    return { accessToken };
  }),

  addExclusion: adminQuery.input(z.object({
    eventId: z.number().int().positive(), giverId: z.number().int().positive(), receiverId: z.number().int().positive(),
    reciprocal: z.boolean().default(false), ...resetInput.shape,
  })).mutation(async ({ input }) => {
    if (input.giverId === input.receiverId) fail("BAD_REQUEST", "Non serve un'esclusione verso sé stessi: è già garantita.");
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      requireResetIfStarted(event, input.confirmReset);
      const database = tx as Db;
      const valid = await database.select({ id: secretSantaParticipants.id }).from(secretSantaParticipants)
        .where(and(eq(secretSantaParticipants.eventId, event.id), inArray(secretSantaParticipants.id, [input.giverId, input.receiverId])));
      if (valid.length !== 2) fail("BAD_REQUEST", "I partecipanti selezionati non appartengono a questo evento.");
      if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
      const pairs: Array<[number, number]> = [[input.giverId, input.receiverId]];
      if (input.reciprocal) pairs.push([input.receiverId, input.giverId]);
      for (const [giverId, excludedReceiverId] of pairs) {
        const [found] = await database.select({ id: secretSantaExclusions.id }).from(secretSantaExclusions).where(and(
          eq(secretSantaExclusions.eventId, event.id), eq(secretSantaExclusions.giverId, giverId), eq(secretSantaExclusions.excludedReceiverId, excludedReceiverId),
        )).limit(1);
        if (!found) await database.insert(secretSantaExclusions).values({ eventId: event.id, giverId, excludedReceiverId });
      }
    });
    return { ok: true };
  }),

  deleteExclusion: adminQuery.input(z.object({ id: z.number().int().positive(), eventId: z.number().int().positive(), ...resetInput.shape })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      requireResetIfStarted(event, input.confirmReset);
      const database = tx as Db;
      if (event.drawStatus !== "not_started") await resetDraw(database, event.id);
      await database.delete(secretSantaExclusions).where(and(eq(secretSantaExclusions.id, input.id), eq(secretSantaExclusions.eventId, event.id)));
    });
    return { ok: true };
  }),

  deleteWishlist: adminQuery.input(z.object({ eventId: z.number().int().positive(), id: z.number().int().positive() })).mutation(async ({ input }) => {
    await getDb().delete(secretSantaWishlist).where(and(eq(secretSantaWishlist.id, input.id), eq(secretSantaWishlist.eventId, input.eventId)));
    return { ok: true };
  }),

  checkSolution: adminQuery.input(idInput).query(async ({ input }) => {
    const db = getDb();
    const [event] = await db.select().from(secretSantaEvents).where(eq(secretSantaEvents.id, input.eventId)).limit(1);
    if (!event) fail("NOT_FOUND", "Evento non trovato.");
    const participants = await db.select().from(secretSantaParticipants).where(and(eq(secretSantaParticipants.eventId, event.id), eq(secretSantaParticipants.status, "approved")));
    if (participants.length < 2) return { possible: false, message: "Servono almeno due partecipanti approvati." };
    const constraints = await getConstraints(db, event);
    const result = generateSantaAssignments(participants, constraints);
    // Non restituiamo mai le coppie: questa verifica comunica solo fattibilità.
    return result.ok
      ? { possible: true, message: `Soluzione verificata per ${participants.length} partecipanti: nessuno estrae sé stesso e tutti ricevono un regalo.` }
      : { possible: false, message: result.message };
  }),

  startDraw: adminQuery.input(idInput).mutation(async ({ input }) => {
    const db = getDb();
    return db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      if (event.drawStatus !== "not_started") fail("CONFLICT", "Gli abbinamenti sono già stati generati: nessuna nuova estrazione casuale verrà eseguita.");
      const database = tx as Db;
      const all = await database.select().from(secretSantaParticipants).where(eq(secretSantaParticipants.eventId, event.id)).for("update");
      if (all.some((p) => p.status === "pending")) fail("CONFLICT", "Approva o elimina prima le iscrizioni in attesa, così nessuno verrà escluso per errore.");
      if (all.length < 2) fail("BAD_REQUEST", "Servono almeno due partecipanti.");
      const constraints = await getConstraints(database, event);
      const result = generateSantaAssignments(all, constraints);
      if (!result.ok) fail("BAD_REQUEST", result.message);
      // Unica transazione: tutti gli abbinamenti sono salvati prima dell'apertura.
      await database.insert(secretSantaAssignments).values(result.pairs.map((pair) => ({ eventId: event.id, ...pair })));
      await database.update(secretSantaEvents).set({ drawStatus: "active", startedAt: new Date() }).where(eq(secretSantaEvents.id, event.id));
      return { ok: true, total: all.length };
    });
  }),

  setDrawPaused: adminQuery.input(z.object({ eventId: z.number().int().positive(), paused: z.boolean() })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      if (input.paused && event.drawStatus !== "active") fail("CONFLICT", "Solo un'estrazione attiva può essere sospesa.");
      if (!input.paused && event.drawStatus !== "paused") fail("CONFLICT", "Solo un'estrazione sospesa può essere ripresa.");
      await (tx as Db).update(secretSantaEvents).set({ drawStatus: input.paused ? "paused" : "active" }).where(eq(secretSantaEvents.id, event.id));
    });
    return { ok: true };
  }),

  archiveEvent: adminQuery.input(idInput).mutation(async ({ input }) => {
    const db = getDb();
    await db.update(secretSantaEvents).set({ archived: 1, showOnHome: 0, registrationOpen: 0 })
      .where(eq(secretSantaEvents.id, input.eventId));
    return { ok: true };
  }),

  resetEvent: adminQuery.input(z.object({
    eventId: z.number().int().positive(), confirmationTitle: z.string(), confirmationPhrase: z.literal("ELIMINA TUTTO"),
  })).mutation(async ({ input }) => {
    const db = getDb();
    await db.transaction(async (tx) => {
      const event = await lockedEvent(tx, input.eventId);
      if (input.confirmationTitle !== event.title) fail("BAD_REQUEST", "Il titolo di conferma non corrisponde.");
      const database = tx as Db;
      await database.delete(secretSantaAssignments).where(eq(secretSantaAssignments.eventId, event.id));
      await database.delete(secretSantaExclusions).where(eq(secretSantaExclusions.eventId, event.id));
      await database.delete(secretSantaWishlist).where(eq(secretSantaWishlist.eventId, event.id));
      await database.delete(secretSantaParticipants).where(eq(secretSantaParticipants.eventId, event.id));
      await database.update(secretSantaEvents).set({
        drawStatus: "not_started", startedAt: null, registrationOpen: 0,
      }).where(eq(secretSantaEvents.id, event.id));
    });
    return { ok: true };
  }),
});

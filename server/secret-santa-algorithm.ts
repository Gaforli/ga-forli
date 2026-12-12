import { randomInt } from "node:crypto";

export interface SantaAlgorithmParticipant {
  id: number;
  normalizedName: string;
}

export interface SantaConstraints {
  exclusions: Array<[number, number]>;
  avoidReciprocal: boolean;
  previousPairs: Array<[string, string]>;
}

export type SantaAssignmentResult =
  | { ok: true; pairs: Array<{ giverId: number; receiverId: number }>; steps: number }
  | { ok: false; reason: "no_static_solution" | "search_limit"; message: string };

// Fisher–Yates con sorgente crittograficamente sicura: niente Math.random().
function secureShuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Verifica prima l'esistenza di un matching perfetto ignorando solo il vincolo
 * dinamico anti-reciproco. Se questo matching non esiste, nessuna soluzione è
 * possibile e si evita una ricerca backtracking inutile.
 */
function hasStaticPerfectMatching(allowed: number[][], n: number): boolean {
  const receiverToGiver = Array<number>(n).fill(-1);
  const visit = (giver: number, seen: boolean[]): boolean => {
    for (const receiver of allowed[giver]) {
      if (seen[receiver]) continue;
      seen[receiver] = true;
      if (receiverToGiver[receiver] === -1 || visit(receiverToGiver[receiver], seen)) {
        receiverToGiver[receiver] = giver;
        return true;
      }
    }
    return false;
  };
  for (let giver = 0; giver < n; giver += 1) {
    if (!visit(giver, Array<boolean>(n).fill(false))) return false;
  }
  return true;
}

/**
 * Genera in anticipo un derangement completo rispettando esclusioni
 * unidirezionali, coppie reciproche e abbinamenti dell'edizione precedente.
 * La scelta MRV + forward checking limita il backtracking anche a 50 persone.
 */
export function generateSantaAssignments(
  participants: SantaAlgorithmParticipant[],
  constraints: SantaConstraints,
  maxSteps = 250_000,
): SantaAssignmentResult {
  const n = participants.length;
  if (n < 2) return { ok: false, reason: "no_static_solution", message: "Servono almeno due partecipanti." };

  const indexById = new Map(participants.map((p, i) => [p.id, i]));
  const excluded = new Set(
    constraints.exclusions
      .filter(([a, b]) => indexById.has(a) && indexById.has(b))
      .map(([a, b]) => `${indexById.get(a)}:${indexById.get(b)}`),
  );
  const previous = new Set(constraints.previousPairs.map(([a, b]) => `${a}:${b}`));

  const allowed = participants.map((giver, gi) =>
    participants.flatMap((receiver, ri) => {
      if (gi === ri || excluded.has(`${gi}:${ri}`)) return [];
      if (previous.has(`${giver.normalizedName}:${receiver.normalizedName}`)) return [];
      return [ri];
    }),
  );

  if (allowed.some((list) => list.length === 0) || !hasStaticPerfectMatching(allowed, n)) {
    return {
      ok: false,
      reason: "no_static_solution",
      message: "Con questi vincoli non esiste una soluzione: controlla le esclusioni, gli abbinamenti precedenti e che ogni persona abbia almeno un destinatario possibile.",
    };
  }

  const assignment = new Map<number, number>();
  const usedReceivers = new Set<number>();
  let steps = 0;

  const candidatesFor = (giver: number): number[] => allowed[giver].filter((receiver) => {
    if (usedReceivers.has(receiver)) return false;
    if (constraints.avoidReciprocal && assignment.get(receiver) === giver) return false;
    return true;
  });

  const search = (): boolean => {
    if (assignment.size === n) return true;
    if (++steps > maxSteps) return false;

    let chosen = -1;
    let chosenCandidates: number[] | null = null;
    for (let giver = 0; giver < n; giver += 1) {
      if (assignment.has(giver)) continue;
      const candidates = candidatesFor(giver);
      if (candidates.length === 0) return false;
      if (!chosenCandidates || candidates.length < chosenCandidates.length) {
        chosen = giver;
        chosenCandidates = candidates;
      }
    }
    if (chosen < 0 || !chosenCandidates) return true;

    for (const receiver of secureShuffle(chosenCandidates)) {
      assignment.set(chosen, receiver);
      usedReceivers.add(receiver);

      // Forward checking: ogni donatore e ogni destinatario ancora liberi devono
      // conservare almeno una possibilità. Nessun nome viene estratto "a clic".
      let viable = true;
      for (let giver = 0; giver < n && viable; giver += 1) {
        if (!assignment.has(giver) && candidatesFor(giver).length === 0) viable = false;
      }
      if (viable) {
        for (let r = 0; r < n && viable; r += 1) {
          if (usedReceivers.has(r)) continue;
          let possible = false;
          for (let giver = 0; giver < n; giver += 1) {
            if (!assignment.has(giver) && candidatesFor(giver).includes(r)) {
              possible = true;
              break;
            }
          }
          if (!possible) viable = false;
        }
      }
      if (viable && search()) return true;
      assignment.delete(chosen);
      usedReceivers.delete(receiver);
      if (steps > maxSteps) return false;
    }
    return false;
  };

  if (!search()) {
    return {
      ok: false,
      reason: "search_limit",
      message: "Non è stata trovata una soluzione entro il limite di sicurezza. Riduci o rendi più mirate le esclusioni, oppure disattiva temporaneamente il divieto di coppie reciproche.",
    };
  }

  return {
    ok: true,
    steps,
    pairs: participants.map((giver, gi) => ({
      giverId: giver.id,
      receiverId: participants[assignment.get(gi)!].id,
    })),
  };
}

export function validateSantaAssignments(
  participants: SantaAlgorithmParticipant[],
  pairs: Array<{ giverId: number; receiverId: number }>,
  constraints: SantaConstraints,
): boolean {
  const n = participants.length;
  if (pairs.length !== n) return false;
  const ids = new Set(participants.map((p) => p.id));
  if (new Set(pairs.map((p) => p.giverId)).size !== n || new Set(pairs.map((p) => p.receiverId)).size !== n) return false;
  const excluded = new Set(constraints.exclusions.map(([a, b]) => `${a}:${b}`));
  const previous = new Set(constraints.previousPairs.map(([a, b]) => `${a}:${b}`));
  const byGiver = new Map(pairs.map((p) => [p.giverId, p.receiverId]));
  const nameById = new Map(participants.map((p) => [p.id, p.normalizedName]));
  for (const pair of pairs) {
    if (!ids.has(pair.giverId) || !ids.has(pair.receiverId) || pair.giverId === pair.receiverId) return false;
    if (excluded.has(`${pair.giverId}:${pair.receiverId}`)) return false;
    if (previous.has(`${nameById.get(pair.giverId)}:${nameById.get(pair.receiverId)}`)) return false;
    if (constraints.avoidReciprocal && byGiver.get(pair.receiverId) === pair.giverId) return false;
  }
  return true;
}

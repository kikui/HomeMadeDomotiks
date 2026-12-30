// Une ambiance ou le robot aspirateur, lancés seuls, à heure fixe ou d'après le soleil, certains jours ; jamais pendant une absence.
export interface Horaire {
    id: string;
    action: 'ambiance' | 'robot';
    // L'identifiant de l'ambiance ; null pour le robot.
    ambiance: string | null;
    // « HH:MM », heure de la maison, ou « sunset+15 » (Core/regles/moments.ts).
    time: string;
    // 1 : lundi … 7 : dimanche.
    days: number[];
    isEnabled: boolean;
    // Les jours sautés à venir, « AAAA-MM-JJ » (« pas de Bonne nuit ce soir »).
    skipped: string[];
    // Le dernier lancement ; problem : ce qui n'a pas suivi, ou null.
    last: { at: string; problem: string | null } | null;
}

// Ce qui se règle.
export type HoraireSettings = Omit<Horaire, 'id' | 'skipped' | 'last'>;

// Des lancements à sauter une seule fois, ou à rétablir, demandés à la voix. day : le jour réglé, « AAAA-MM-JJ ».
export interface HoraireProposal {
    action: 'skip' | 'restore';
    horaires: { id: string, day: string }[];
}

// Une ambiance lancée seule, à heure fixe ou d'après le soleil, certains jours ; jamais pendant une absence.
export interface Horaire {
    id: string;
    // L'identifiant de l'ambiance.
    ambiance: string;
    // « HH:MM », heure de la maison, ou « sunset+15 » (Core/regles/moments.ts).
    time: string;
    // 1 : lundi … 7 : dimanche.
    days: number[];
    isEnabled: boolean;
    // Le dernier lancement ; problem : ce qui n'a pas suivi, ou null.
    last: { at: string; problem: string | null } | null;
}

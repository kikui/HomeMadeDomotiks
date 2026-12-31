export interface Target {
    card: string;
    id: string;
}

// Quelqu'un entre dans la pièce du capteur : la lampe, ou toute la pièce `room`, s'allume. L'une des deux est null.
export interface Regle {
    id: string;
    sensor: Target;
    lamp: Target | null;
    room: string | null;
    // En %, de 1 à 100, et « #rrggbb » : donnés en allumant, aux lampes qui les ont. null : la lampe garde le sien.
    brightness: number | null;
    color: string | null;
    // Minutes sans personne avant d'éteindre ; null : ne jamais éteindre.
    offAfterMinutes: number | null;
    // « HH:MM », heure de la maison, ou « sunset+15 » (Core/regles/moments.ts) ; null tous les deux : à toute heure.
    from: string | null;
    to: string | null;
    isEnabled: boolean;
}

// Une pièce qui a des règles actives (leurs id), ou que l'on a mise en pause : ses règles n'allument ni n'éteignent rien pendant ce temps.
export interface ReglesRoom {
    room: string;
    // null : pas en pause.
    minutesLeft: number | null;
    regles: string[];
}

// Une pause demandée à la voix, à rendre telle quelle pour la confirmer.
export interface PauseProposal {
    action: 'pause';
    rooms: string[];
    minutes: number;
}

export interface Absence {
    isActive: boolean;
    // Le soir, une lampe à la fois s'allume comme si quelqu'un était là.
    simulates: boolean;
    // Lancer le robot aspirateur au départ.
    cleans: boolean;
    since: string | null;
    // Le dernier retour, s'il date de moins d'un jour : un résumé (Retour) attend.
    backAt: string | null;
    // Lampes que le départ n'a pas encore pu éteindre.
    stillOn: (Target & { name: string })[];
    // Ce qui empêche le robot de partir ; il réessaie seul.
    robotProblem: string | null;
    // Ce qui empêche la porte de se verrouiller ; l'API réessaie seule.
    doorProblem: string | null;
}

// Ce qui s'est passé pendant la dernière absence, une chose par ligne ; null : pas de retour récent.
export interface Retour {
    backAt: string | null;
    text: string | null;
}

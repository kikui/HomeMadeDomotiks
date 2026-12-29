// Une ligne du journal de la maison.
export interface JournalEvent {
    id: string;
    at: string;
    text: string;
    // « Au doigt », « Horaire de 23:00 »…
    how: string | null;
    // Qui l'a fait, si l'API le sait et si ce compte peut le voir.
    person: string | null;
    // Ce qui n'a pas suivi, ou null.
    problem: string | null;
}

export interface Journal {
    // La plus récente d'abord.
    events: JournalEvent[];
    hasMore: boolean;
}

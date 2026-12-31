// Ce qu'une minuterie éteint : une lampe, toutes celles d'une pièce, ou une prise ; les autres sont null.
export interface MinuterieTarget {
    lamp: { card: string, id: string } | null;
    room: string | null;
    plug: { card: string, id: string } | null;
}

// turnsOn : allumer aussi la prise, tout de suite. Jamais pour une lampe ni une pièce.
export interface MinuterieRequest extends MinuterieTarget {
    minutes: number;
    turnsOn?: boolean;
}

export interface Minuterie extends MinuterieTarget {
    id: string;
    // Arrondi au-dessus. 0 : l'heure est passée, la carte ne répond pas encore.
    minutesLeft: number;
}

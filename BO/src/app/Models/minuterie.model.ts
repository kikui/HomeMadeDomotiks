// Ce qu'une minuterie éteint : une lampe, ou toute une pièce ; l'autre est null.
export interface MinuterieTarget {
    lamp: { card: string, id: string } | null;
    room: string | null;
}

export interface Minuterie extends MinuterieTarget {
    id: string;
    // Arrondi au-dessus. 0 : l'heure est passée, la carte ne répond pas encore.
    minutesLeft: number;
}

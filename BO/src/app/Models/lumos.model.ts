// Une pièce à éteindre demandée à la voix et mal entendue, à rendre telle quelle pour le faire.
export interface LumosProposal {
    action: 'off';
    rooms: string[];
}

// Une lampe ou une prise dont le verbe a été mal entendu, à rendre telle quelle pour l'allumer ou l'éteindre.
export interface SwitchProposal {
    action: 'switch';
    isActive: boolean;
    kind: 'lamps' | 'plugs';
    items: { card: string; id: string }[];
}

// Ce qui se règle sur une lampe.
export interface LumosSettings {
    isActive: boolean;
    // « #rrggbb », en minuscules.
    color: string;
    // En %, de 1 à 100.
    brightness: number;
}

// Une lampe, telle que la donne l'API (voir API/PROTOCOLE-CARTE.md).
export interface Lumos {
    // Uniques à elles deux : deux cartes peuvent avoir une lampe du même id.
    card: string;
    id: string;
    name: string;
    // null : la carte ne dit pas où elle est.
    room: string | null;
    // État réel, annoncé par la carte.
    isActive: boolean;
    // null : la lampe n'a pas ce réglage.
    color: string | null;
    brightness: number | null;
    // Réglages demandés que la carte n'a pas encore confirmés, sinon null.
    wanted: Partial<LumosSettings> | null;
    isOnline: boolean;
}

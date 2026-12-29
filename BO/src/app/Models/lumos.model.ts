// Une lampe, telle que la donne l'API (voir API/PROTOCOLE-CARTE.md).
export interface Lumos {
    // Uniques à elles deux : deux cartes peuvent avoir une lampe du même id.
    card: string;
    id: string;
    name: string;
    // État réel, annoncé par la carte.
    isActive: boolean;
    // Ordre que la carte n'a pas encore confirmé, sinon null.
    wanted: boolean | null;
    isOnline: boolean;
}

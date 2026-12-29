import { LumosSettings } from './lumos.model';

// L'état voulu d'une lampe ; un réglage absent ne change pas.
export interface AmbianceLamp extends Partial<LumosSettings> {
    card: string;
    id: string;
    isActive: boolean;
}

export interface Ambiance {
    id: string;
    name: string;
    lamps: AmbianceLamp[];
    // Verrouille aussi la porte. Rien ne permet de l'ouvrir.
    locksDoor: boolean;
}

// Le résultat d'un lancement : combien de lampes ont reçu leur ordre, celles qui n'ont pas pu, et la porte.
export interface AmbianceLaunch {
    ordered: number;
    missed: { card: string; id: string; message: string }[];
    // null : l'ambiance ne touche pas à la porte ; false : la serrure n'a pas répondu.
    isDoorLocked: boolean | null;
}

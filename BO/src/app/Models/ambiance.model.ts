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
}

// Le résultat d'un lancement : combien de lampes ont reçu leur ordre, et celles qui n'ont pas pu.
export interface AmbianceLaunch {
    ordered: number;
    missed: { card: string; id: string; message: string }[];
}

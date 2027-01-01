import { LumosSettings } from './lumos.model';
import { Target } from './regle.model';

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
    // Les prises à éteindre. Rien ne permet d'en allumer une.
    plugsOff: Target[];
    // Verrouille aussi la porte. Rien ne permet de l'ouvrir.
    locksDoor: boolean;
}

// Une ambiance demandée à la voix et mal entendue, à rendre telle quelle pour la lancer.
export interface AmbianceProposal {
    action: 'launch';
    ambiance: string;
}

// Le résultat d'un lancement : combien de lampes et de prises (isPlug) ont reçu leur ordre, celles qui n'ont pas pu, et la porte.
export interface AmbianceLaunch {
    ordered: number;
    missed: { card: string; id: string; isPlug?: true; message: string }[];
    // null : l'ambiance ne touche pas à la porte ; false : la serrure n'a pas répondu.
    isDoorLocked: boolean | null;
}

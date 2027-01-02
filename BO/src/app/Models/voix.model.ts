import { AmbianceLaunch, AmbianceProposal } from './ambiance.model';
import { HoraireProposal } from './horaire.model';
import { LumosProposal, SwitchProposal } from './lumos.model';
import { PauseProposal } from './regle.model';
import { ReveilProposal } from './reveil.model';

export interface Voix {
    // false : les modèles ne sont pas sur le serveur, rien à proposer.
    isInstalled: boolean;
    // À lire à voix haute, dans l'ordre, pour apprendre sa voix.
    phrases: string[];
    // Combien le compte connecté en a déjà lu ; toutes : sa voix commande la maison.
    learned: number;
    // Voix apprises dans la maison, tous comptes confondus.
    voices: number;
}

export interface VoixOrder {
    // Ce qui a été entendu, par qui, et ce qui est fait.
    text: string;
    // null : verrouiller la porte ne demande pas qui parle.
    person: string | null;
    done: string;
    // Les lampes qui n'ont pas suivi.
    missed: AmbianceLaunch['missed'];
    // null : l'ordre ne verrouille pas la porte ; false : il le devait, la serrure n'a pas répondu.
    isDoorLocked: AmbianceLaunch['isDoorLocked'];
    // Ouvrir la porte : rien n'est fait tant que le téléphone n'a pas confirmé, page Porte.
    needsPhone: boolean;
    // Un réveil à régler ou à couper, des règles à mettre en pause, un horaire à sauter, une ambiance, une pièce, une lampe ou une prise mal entendue (« mais bonne nuit », « il sent le salon ») : rien n'est fait tant que ce qui a
    // peut-être été mal entendu n'est pas confirmé.
    proposal?: ReveilProposal | PauseProposal | HoraireProposal | AmbianceProposal | LumosProposal | SwitchProposal;
}

// Ce qui est fait une fois la proposition confirmée ; missed : une ambiance, une pièce, une lampe ou une prise ; isDoorLocked : une ambiance seulement.
export type VoixConfirmed = Pick<VoixOrder, 'done'> & Partial<Pick<VoixOrder, 'missed' | 'isDoorLocked'>>;

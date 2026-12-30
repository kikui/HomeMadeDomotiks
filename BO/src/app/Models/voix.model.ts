import { AmbianceLaunch } from './ambiance.model';
import { HoraireProposal } from './horaire.model';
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
    // Un réveil à régler ou à couper, des règles à mettre en pause, un horaire à sauter : rien n'est fait tant que le jour, l'heure ou la durée, peut-être mal entendue,
    // n'est pas confirmée.
    proposal?: ReveilProposal | PauseProposal | HoraireProposal;
}

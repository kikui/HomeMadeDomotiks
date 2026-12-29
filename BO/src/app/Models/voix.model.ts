import { AmbianceLaunch } from './ambiance.model';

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
    person: string;
    done: string;
    // Les lampes qui n'ont pas suivi.
    missed: AmbianceLaunch['missed'];
}

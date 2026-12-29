export const NOT_LOCKED = "La porte n'est pas verrouillée : la serrure ne répond pas.";

export interface Porte {
    name: string;
    isSimulated: boolean;
    // null : la serrure n'a jamais répondu depuis le démarrage de l'API.
    isLocked: boolean | null;
    // false : le reste est le dernier état connu.
    isOnline: boolean;
    // Minutes entre une ouverture et le verrouillage automatique ; null : jamais.
    lockAfterMinutes: number | null;
    // Porte ouverte : quand elle se verrouillera seule ; null : elle ne le fera pas.
    lockAt: string | null;
    // Ce qui empêche ce verrouillage ; l'API réessaie seule.
    lockProblem: string | null;
    // false : ce compte ne peut que verrouiller.
    canOpen: boolean;
    // Le téléphone qui confirme les ouvertures de ce compte.
    phone: { id: string; addedAt: string } | null;
    // Une voix a demandé l'ouverture ; elle attend le téléphone, une minute.
    request: { challenge: string; person: string } | null;
    // Les dernières ouvertures. isConfirmed à false : la serrure n'a pas répondu.
    openings: { at: string; person: string; isConfirmed: boolean }[];
}

// Ce qu'il faut pour enregistrer ou retirer un téléphone.
export interface PhoneSetup {
    challenge: string;
    user: { id: string; name: string };
}

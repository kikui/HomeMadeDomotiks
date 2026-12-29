import { User } from './user.model';

export interface Token {
    id: string;
    isAdmin: boolean;
    expiresAt: number;
    // Donné sans mot de passe (MAISON_CONNEXION_AUTO sur le serveur) : se renouvelle seul.
    isAuto?: boolean;
}

export interface TokenUser {
    token: string;
    user: User;
}

// keep : le jeton survit à la fermeture de l'application (localStorage) ; sinon il part avec l'onglet (sessionStorage).
export function saveToken(token: string, keep: boolean) {
    clearToken();
    (keep ? localStorage : sessionStorage).setItem('token', token);
}

// Un jeton qui en remplace un autre, là où l'ancien était gardé.
export function replaceToken(token: string) {
    saveToken(token, sessionStorage.getItem('token') === null);
}

export function getToken(): string | null {
    return sessionStorage.getItem('token') ?? localStorage.getItem('token');
}

// Sans argument : tous les jetons. Avec un jeton refusé : lui seul, un autre onglet a pu en garder un plus récent.
export function clearToken(refused?: string) {
    for (const storage of [sessionStorage, localStorage]) {
        if (refused === undefined || storage.getItem('token') === refused) storage.removeItem('token');
    }
}

// Lit le contenu d'un jeton sans vérifier sa signature : c'est l'API qui décide, ici on choisit seulement quoi afficher.
export function decodeToken(token: string | null): Token | null {
    try {
        const payload = token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(payload));
    } catch {
        return null;
    }
}

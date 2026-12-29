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

export function saveToken(token: string) {
    sessionStorage.setItem('token', token);
}

export function getToken(): string | null {
    return sessionStorage.getItem('token');
}

export function clearToken() {
    sessionStorage.removeItem('token');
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

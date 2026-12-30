// Comme l'API, qui refuse un mot de passe plus court.
export const MIN_PASSWORD = 8;

export interface User {
    id: string;
    email: string;
    pseudo: string;
    isAdmin: boolean;
}

export interface NewUser {
    email: string;
    pseudo: string;
    password: string;
}

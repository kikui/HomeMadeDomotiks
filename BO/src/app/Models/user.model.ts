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

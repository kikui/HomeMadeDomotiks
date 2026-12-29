import { Token } from '../app/Models/token.model';

// Un jeton lisible par le back-office, à la signature inventée (tests seulement).
export function fakeToken(content: Partial<Token>): string {
    const encode = (value: object) =>
        btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return [encode({ alg: 'HS256', typ: 'JWT' }), encode({ id: '1', isAdmin: false, ...content }), 'signature'].join('.');
}

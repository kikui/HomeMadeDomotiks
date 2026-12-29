import { Injectable } from '@angular/core';
import { PhoneSetup } from '../Models/porte.model';
import { Refusal } from '../Core/action';

// Tout en base64url, comme l'API l'attend.
export interface PhoneAnswer {
    id: string;
    clientDataJSON: string;
    authenticatorData: string;
}
export interface PhoneKey extends PhoneAnswer {
    publicKey: string;
}
export interface PhoneSignature extends PhoneAnswer {
    signature: string;
}

// ES256 et RS256, les deux que l'API sait vérifier.
const ALGORITHMS = [-7, -257];
const WAIT_MS = 60_000;

export function toBase64Url(data: ArrayBuffer): string {
    return btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

// La clé que ce téléphone garde (WebAuthn) et ne prête qu'après l'empreinte, le visage ou le code de son propriétaire.
// À part, pour que les tests en mettent un faux. Tout échec est un Refusal, dont le message se montre tel quel.
@Injectable({
    providedIn: 'root'
})
export class TelephoneService {

    async create({ challenge, user }: PhoneSetup): Promise<PhoneKey> {
        const credential = await this.ask(() => navigator.credentials.create({
            publicKey: {
                challenge: fromBase64Url(challenge),
                rp: { name: 'Maison' },
                user: { id: new TextEncoder().encode(user.id), name: user.name, displayName: user.name },
                pubKeyCredParams: ALGORITHMS.map(alg => ({ type: 'public-key', alg })),
                // platform : l'appareil lui-même, pas une clé USB. discouraged : là où c'est possible, la clé n'en sort jamais.
                authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
                timeout: WAIT_MS
            }
        }));
        const response = credential.response as AuthenticatorAttestationResponse;
        const publicKey = response.getPublicKey?.();
        if (!publicKey) throw new Refusal('Ce navigateur ne sait pas enregistrer cet appareil.');
        return {
            id: credential.id,
            clientDataJSON: toBase64Url(response.clientDataJSON),
            authenticatorData: toBase64Url(response.getAuthenticatorData()),
            publicKey: toBase64Url(publicKey)
        };
    }

    async sign(challenge: string, id: string): Promise<PhoneSignature> {
        const credential = await this.ask(() => navigator.credentials.get({
            publicKey: {
                challenge: fromBase64Url(challenge),
                allowCredentials: [{ type: 'public-key', id: fromBase64Url(id), transports: ['internal'] }],
                userVerification: 'required',
                timeout: WAIT_MS
            }
        }));
        const response = credential.response as AuthenticatorAssertionResponse;
        return {
            id: credential.id,
            clientDataJSON: toBase64Url(response.clientDataJSON),
            authenticatorData: toBase64Url(response.authenticatorData),
            signature: toBase64Url(response.signature)
        };
    }

    private async ask(question: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
        // Absent hors HTTPS (sauf sur localhost).
        if (!window.PublicKeyCredential) throw new Refusal('Cet appareil ne peut pas confirmer : il faut HTTPS et un navigateur récent.');
        try {
            return await question() as PublicKeyCredential;
        } catch {
            // Le navigateur ne dit pas lequel des deux.
            throw new Refusal("Rien n'a été confirmé : geste annulé, ou ce n'est pas le téléphone enregistré.");
        }
    }
}

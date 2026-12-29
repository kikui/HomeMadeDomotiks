import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { from, Observable, switchMap, timeout } from 'rxjs';
import { API_URL } from '../api';
import { TIMEOUT_MS } from '../Core/action';
import { PhoneSetup, Porte } from '../Models/porte.model';
import { TelephoneService } from './telephone.service';

const URL = API_URL + '/porte';
// Le temps de poser son doigt : à donner à Action. Les appels à l'API, eux, gardent leur délai ici.
export const PHONE_TIMEOUT_MS = 90_000;

// Chaque geste rend la porte après lui.
@Injectable({
    providedIn: 'root'
})
export class PorteService {

    private httpClient = inject(HttpClient);
    private telephone = inject(TelephoneService);

    get(): Observable<Porte> {
        return this.httpClient.get<Porte>(URL);
    }

    lock(): Observable<Porte> {
        return this.httpClient.post<Porte>(URL + '/lock', null);
    }

    setLockAfter(lockAfterMinutes: number | null): Observable<Porte> {
        return this.httpClient.put<Porte>(URL + '/settings', { lockAfterMinutes });
    }

    cancel(): Observable<Porte> {
        return this.httpClient.delete<Porte>(URL + '/request');
    }

    confirm(challenge: string, phone: string): Observable<Porte> {
        return from(this.telephone.sign(challenge, phone)).pipe(switchMap(signature => this.post<Porte>('/confirm', signature)));
    }

    addPhone(): Observable<Porte> {
        return this.setup().pipe(
            switchMap(setup => this.telephone.create(setup)),
            switchMap(key => this.post<Porte>('/phone', key))
        );
    }

    removePhone(phone: string): Observable<Porte> {
        return this.setup().pipe(
            switchMap(({ challenge }) => this.telephone.sign(challenge, phone)),
            switchMap(signature => this.post<Porte>('/phone/remove', signature))
        );
    }

    private setup(): Observable<PhoneSetup> {
        return this.post<PhoneSetup>('/phone/challenge', null);
    }

    private post<T>(path: string, body: unknown): Observable<T> {
        return this.httpClient.post<T>(URL + path, body).pipe(timeout(TIMEOUT_MS));
    }
}

import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { Soleil } from '../Models/soleil.model';

@Injectable({
    providedIn: 'root'
})
export class SoleilService {

    private httpClient = inject(HttpClient);

    get(): Observable<Soleil> {
        return this.httpClient.get<Soleil>(API_URL + '/soleil');
    }
}

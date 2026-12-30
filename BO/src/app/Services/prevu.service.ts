import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { Prevu } from '../Models/prevu.model';

@Injectable({
    providedIn: 'root'
})
export class PrevuService {

    private httpClient = inject(HttpClient);

    get(): Observable<Prevu> {
        return this.httpClient.get<Prevu>(API_URL + '/prevu');
    }
}

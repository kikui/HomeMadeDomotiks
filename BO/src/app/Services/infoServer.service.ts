import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { InfoServer } from '../Models/infoServer.model';

@Injectable({
    providedIn: 'root'
})
export class InfoServerService {

    private httpClient = inject(HttpClient);

    getInfos(): Observable<InfoServer> {
        return this.httpClient.get<InfoServer>(API_URL + '/server/infos');
    }
}

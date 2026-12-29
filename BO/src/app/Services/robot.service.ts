import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { Robot, RobotOrder } from '../Models/robot.model';

@Injectable({
    providedIn: 'root'
})
export class RobotService {

    private httpClient = inject(HttpClient);

    get(): Observable<Robot> {
        return this.httpClient.get<Robot>(API_URL + '/robot');
    }

    // Rend le robot après l'ordre.
    order(order: RobotOrder): Observable<Robot> {
        return this.httpClient.post<Robot>(`${API_URL}/robot/${order}`, null);
    }
}

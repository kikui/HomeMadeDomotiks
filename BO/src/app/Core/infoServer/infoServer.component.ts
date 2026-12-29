import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { catchError, EMPTY, exhaustMap, finalize, merge, Subject, timer } from 'rxjs';
import { InfoServer } from '../../Models/infoServer.model';
import { AuthService } from '../../Services/auth.service';
import { InfoServerService } from '../../Services/infoServer.service';
import { formatUptime } from './uptime';

const REFRESH_MS = 30_000;

@Component({
    selector: 'app-infos',
    imports: [DatePipe, MatButtonModule, RouterLink],
    templateUrl: './infoServer.component.html',
    styleUrl: './infoServer.component.scss'
})
export class InfoServerComponent {

    private infoServerService = inject(InfoServerService);

    readonly isAdmin = inject(AuthService).isAdmin();
    readonly infos = signal<InfoServer | null>(null);
    readonly readAt = signal<Date | null>(null);
    readonly failed = signal(false);
    readonly loading = signal(false);
    readonly refresh = new Subject<void>();
    readonly formatUptime = formatUptime;

    constructor() {
        // exhaustMap : un appel encore en cours n'est pas doublé.
        merge(timer(0, REFRESH_MS), this.refresh).pipe(
            exhaustMap(() => {
                this.loading.set(true);
                return this.infoServerService.getInfos().pipe(
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    }),
                    finalize(() => this.loading.set(false))
                );
            }),
            takeUntilDestroyed()
        ).subscribe(infos => {
            this.infos.set(infos);
            this.readAt.set(new Date());
            this.failed.set(false);
        });
    }
}

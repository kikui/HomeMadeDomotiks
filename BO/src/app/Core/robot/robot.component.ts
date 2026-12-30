import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { catchError, EMPTY, exhaustMap, fromEvent, map, merge, startWith, Subject, switchMap, timeout, timer } from 'rxjs';
import { Robot, RobotOrder, RobotStatus } from '../../Models/robot.model';
import { RobotService } from '../../Services/robot.service';
import { VoixService } from '../../Services/voix.service';
import { Action, TIMEOUT_MS } from '../action';
import { AlertesComponent } from '../capteurs/alertes.component';

const REFRESH_MS = 5000;
const STATUS: Record<RobotStatus, string> = {
    cleaning: 'Nettoie',
    returning: 'Rentre à la base',
    docked: 'Sur sa base',
    idle: 'Arrêté, hors de sa base',
    error: 'Bloqué'
};
// Les ordres qui ont un sens dans chaque état.
const ORDERS: Record<RobotStatus, RobotOrder[]> = {
    cleaning: ['stop', 'dock'],
    returning: ['start', 'stop'],
    docked: ['start'],
    idle: ['start', 'dock'],
    error: []
};
const BUTTONS: { order: RobotOrder, label: string }[] = [
    { order: 'start', label: 'Lancer' },
    { order: 'stop', label: 'Arrêter' },
    { order: 'dock', label: 'Renvoyer à la base' }
];
const LOW_BATTERY = 20;

@Component({
    selector: 'app-robot',
    imports: [AlertesComponent, MatButtonModule],
    templateUrl: './robot.component.html',
    styleUrl: './robot.component.scss'
})
export class RobotComponent {

    private robotService = inject(RobotService);
    private document = inject(DOCUMENT);

    // Relire la page, dans tant de millisecondes.
    private readonly refresh = new Subject<number>();
    private readonly action = new Action(inject(DestroyRef), () => this.refresh.next(0));
    readonly error = this.action.error;

    readonly robot = signal<Robot | null>(null);
    readonly failed = signal(false);
    readonly buttons = BUTTONS;
    readonly lowBattery = LOW_BATTERY;

    readonly status = computed(() => {
        const robot = this.robot();
        if (!robot?.status) return 'État inconnu';
        const isCharging = robot.status === 'docked' && robot.battery! < 100;
        return STATUS[robot.status] + (isCharging ? ', en charge' : '');
    });
    private readonly orders = computed(() => {
        const robot = this.robot();
        return robot?.status && robot.isOnline && !this.failed() && !this.action.busy() ? ORDERS[robot.status] : [];
    });

    constructor() {
        // Relu sans arrêt, sauf page cachée. Après un ordre, la lecture en cours est abandonnée : elle montrerait l'ancien état.
        merge(fromEvent(this.document, 'visibilitychange').pipe(map(() => 0)), this.refresh, inject(VoixService).ordered.pipe(map(() => 0))).pipe(
            startWith(0),
            switchMap(delay => this.document.hidden ? EMPTY : timer(delay, REFRESH_MS).pipe(
                exhaustMap(() => this.robotService.get().pipe(
                    timeout(TIMEOUT_MS),
                    catchError(() => {
                        this.failed.set(true);
                        return EMPTY;
                    })
                ))
            )),
            takeUntilDestroyed()
        ).subscribe(robot => {
            this.robot.set(robot);
            this.failed.set(false);
        });
    }

    can(order: RobotOrder): boolean {
        return this.orders().includes(order);
    }

    send(order: RobotOrder) {
        if (!this.can(order)) return;
        this.action.run(this.robotService.order(order), robot => {
            this.robot.set(robot);
            this.refresh.next(REFRESH_MS);
        });
    }
}

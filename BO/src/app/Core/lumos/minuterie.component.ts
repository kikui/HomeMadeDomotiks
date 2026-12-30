import { Component, input, output } from '@angular/core';
import { Minuterie } from '../../Models/minuterie.model';

const CHOICES = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240];

// « 45 min », « 1 h », « 1 h 05 »
function textOf(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const rest = minutes % 60;
    return `${Math.floor(minutes / 60)} h${rest > 0 ? ' ' + String(rest).padStart(2, '0') : ''}`;
}

// Éteindre au bout d'un temps choisi : une liste, qui montre aussi le temps qui reste et permet d'en changer.
@Component({
    selector: 'app-minuterie',
    template: `
        <select #list [attr.aria-label]="'Minuterie : ' + name()" [disabled]="disabled()" (change)="choose(list)">
            <option value="">{{ status() }}</option>
            @for (choice of choices; track choice.minutes) {
                <option [value]="choice.minutes">dans {{ choice.text }}</option>
            }
        </select>
        @if (timer(); as timer) {
            <button type="button" [attr.aria-label]="'Annuler la minuterie : ' + name()"
                (click)="cancelled.emit(timer.id); list.focus()">Annuler</button>
        }
    `,
    styleUrl: './minuterie.component.scss'
})
export class MinuterieComponent {

    // Ce qu'elle éteint, pour les lecteurs d'écran.
    readonly name = input.required<string>();
    readonly timer = input<Minuterie>();
    readonly disabled = input(false);
    readonly chosen = output<number>();
    readonly cancelled = output<string>();

    readonly choices = CHOICES.map(minutes => ({ minutes, text: textOf(minutes) }));

    status(): string {
        const timer = this.timer();
        if (!timer) return 'Éteindre dans…';
        return timer.minutesLeft > 0 ? `S'éteint dans ${textOf(timer.minutesLeft)}` : 'Attend la carte pour éteindre';
    }

    choose(list: HTMLSelectElement) {
        if (list.value === '') return;
        this.chosen.emit(Number(list.value));
        // La première ligne dit ce qui est en cours.
        list.value = '';
    }
}

import { Component, input, output } from '@angular/core';
import { Minuterie } from '../../Models/minuterie.model';
import { durationText } from '../durees';

const CHOICES = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240];

// Éteindre au bout d'un temps choisi : une liste, qui montre aussi le temps qui reste et permet d'en changer. À l'arrêt (isOn : false), la même
// liste allume pour ce temps ; elle ne change pas de place, le clavier y reste.
@Component({
    selector: 'app-minuterie',
    template: `
        <select #list [attr.aria-label]="(isOn() ? 'Minuterie : ' : 'Allumer pendant : ') + name()" [disabled]="disabled()" (change)="choose(list)">
            <option value="">{{ status() }}</option>
            @for (choice of choices; track choice.minutes) {
                <option [value]="choice.minutes">{{ isOn() ? 'dans ' : '' }}{{ choice.text }}</option>
            }
        </select>
        @if (isOn() && timer(); as timer) {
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
    readonly isOn = input(true);
    readonly chosen = output<number>();
    readonly cancelled = output<string>();

    readonly choices = CHOICES.map(minutes => ({ minutes, text: durationText(minutes) }));

    status(): string {
        if (!this.isOn()) return 'Allumer pendant…';
        const timer = this.timer();
        if (!timer) return 'Éteindre dans…';
        return timer.minutesLeft > 0 ? `S'éteint dans ${durationText(timer.minutesLeft)}` : 'Attend la carte';
    }

    choose(list: HTMLSelectElement) {
        if (list.value === '') return;
        this.chosen.emit(Number(list.value));
        // La première ligne dit ce qui est en cours.
        list.value = '';
    }
}

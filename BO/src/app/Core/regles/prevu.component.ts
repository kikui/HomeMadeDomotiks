import { Component, input } from '@angular/core';
import { PrevuDay } from './prevu';

// Ce que la maison va faire seule d'ici demain soir.
@Component({
    selector: 'app-prevu',
    templateUrl: './prevu.component.html',
    styleUrl: './prevu.component.scss'
})
export class PrevuComponent {

    readonly days = input.required<PrevuDay[]>();
    readonly isAway = input.required<boolean>();
}

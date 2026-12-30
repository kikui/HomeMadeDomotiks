import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { PrevuDay, Skip } from './prevu';

// Ce que la maison va faire seule d'ici demain soir.
@Component({
    selector: 'app-prevu',
    imports: [MatButtonModule],
    templateUrl: './prevu.component.html',
    styleUrl: './prevu.component.scss'
})
export class PrevuComponent {

    readonly days = input.required<PrevuDay[]>();
    readonly isAway = input.required<boolean>();
    // Un geste est en cours sur la page.
    readonly busy = input.required<boolean>();
    readonly toggled = output<Skip>();
}

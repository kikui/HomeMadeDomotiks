import { Component, computed, DestroyRef, inject, linkedSignal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';

// Les mêmes bornes que l'API (oubli.model.js).
const MAX_HOURS = 72;
const DEFAULT_HOURS = 6;

// Au bout de combien de temps une prise allumée par quelqu'un est oubliée, sous les prises de la page Lumos.
@Component({
    selector: 'app-oubli',
    imports: [MatButtonModule],
    templateUrl: './oubli.component.html',
    styleUrl: '../capteurs/seuils.component.scss'
})
export class OubliComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    readonly MAX_HOURS = MAX_HOURS;
    // undefined : pas encore lu ; null : ne pas prévenir.
    readonly hours = this.alerteService.plugHours;
    // Une relecture qui n'apporte rien ne touche pas à ce qui est en train d'être écrit. value reste écrit case décochée.
    readonly draft = linkedSignal(() => ({ isOn: this.hours() !== null, value: `${this.hours() ?? DEFAULT_HOURS}` }));

    readonly summary = computed(() => {
        const hours = this.hours();
        return hours === null ? 'ne pas prévenir' : `prévenir après ${hours}\u00a0h`;
    });
    readonly canSave = computed(() => {
        const { isOn, value } = this.draft();
        const hours = Number(value);
        return !this.action.busy() && (!isOn || (Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS));
    });

    change(changes: Partial<{ isOn: boolean, value: string }>) {
        this.action.clear();
        this.draft.update(draft => ({ ...draft, ...changes }));
    }

    save() {
        if (!this.canSave()) return;
        const { isOn, value } = this.draft();
        this.action.run(this.alerteService.savePlugs(isOn ? Number(value) : null), () => {
            this.action.done.set('Durée enregistrée.');
            this.alerteService.reload();
        });
    }
}

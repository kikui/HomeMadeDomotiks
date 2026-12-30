import { Component, computed, DestroyRef, effect, inject, input, linkedSignal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Seuils } from '../../Models/alerte.model';
import { Capteur } from '../../Models/capteur.model';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';
import { boundText, Limit, LimitName, LIMITS } from './limites';

// Un champ : value est ce qui est écrit, gardé case décochée.
interface Field {
    isOn: boolean;
    value: string;
}

// Quand prévenir, pour une pièce.
@Component({
    selector: 'app-seuils',
    imports: [MatButtonModule],
    templateUrl: './seuils.component.html',
    styleUrl: './seuils.component.scss'
})
export class SeuilsComponent {

    private alerteService = inject(AlerteService);
    readonly action = new Action(inject(DestroyRef), () => this.alerteService.reload());

    readonly capteur = input.required<Capteur>();

    private readonly saved = computed(() => this.alerteService.seuilsOf(this.capteur()));
    // Seulement ce que ce capteur mesure.
    readonly fields = computed(() => this.saved() ? LIMITS.filter(({ measure }) => this.capteur().measures[measure] !== undefined) : []);

    private readonly key = computed(() => `${this.capteur().card}/${this.capteur().id}`);

    // Un texte : une relecture qui n'apporte rien ne touche pas à ce qui est en train d'être écrit ; changer de pièce, si.
    private readonly source = computed(() => JSON.stringify(this.saved()));
    readonly draft = linkedSignal<string, Record<LimitName, Field>>({
        source: this.source,
        computation: source => {
            const saved = JSON.parse(source) as Seuils | null;
            const field = ({ name, value }: Limit) => ({ isOn: (saved?.[name] ?? null) !== null, value: `${saved?.[name] ?? value}` });
            return { minTemperature: field(LIMITS[0]), maxTemperature: field(LIMITS[1]), maxHumidity: field(LIMITS[2]) };
        }
    });

    readonly summary = computed(() => {
        const saved = this.saved();
        const parts = this.fields().filter(({ name }) => saved![name] !== null).map(field => boundText(field, saved!));
        return parts.join(', ') || 'seulement si le capteur est muet';
    });
    // La même température serait trop froide et trop chaude à la fois ; l'API le refuse aussi.
    readonly isCrossed = computed(() => {
        const { minTemperature: min, maxTemperature: max } = this.draft();
        return this.fields().some(({ name }) => name === 'minTemperature') && min.isOn && max.isOn
            && min.value.trim() !== '' && max.value.trim() !== '' && Number(min.value) >= Number(max.value);
    });
    readonly canSave = computed(() => !this.action.busy() && !this.isCrossed() && this.fields().every(({ name, min, max }) => {
        const { isOn, value } = this.draft()[name];
        return !isOn || (value.trim() !== '' && Number(value) >= min && Number(value) <= max);
    }));

    constructor() {
        // Une autre pièce : le message de la précédente ne la regarde pas.
        effect(() => {
            this.key();
            untracked(() => this.action.clear());
        });
    }

    change(name: LimitName, changes: Partial<Field>) {
        this.action.clear();
        this.draft.update(draft => ({ ...draft, [name]: { ...draft[name], ...changes } }));
    }

    save() {
        const saved = this.saved();
        if (!saved || !this.canSave()) return;
        const { card, id, room } = this.capteur();
        const read = (name: LimitName) => {
            // Une mesure que ce capteur n'a pas garde son seuil.
            if (!this.fields().some(field => field.name === name)) return saved[name];
            const { isOn, value } = this.draft()[name];
            return isOn ? Number(value) : null;
        };
        this.action.run(this.alerteService.save({ card, id, minTemperature: read('minTemperature'), maxTemperature: read('maxTemperature'), maxHumidity: read('maxHumidity') }), () => {
            this.action.done.set(`Alertes enregistrées : ${room}.`);
            this.alerteService.reload();
        });
    }
}

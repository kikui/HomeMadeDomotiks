import { Component, computed, DestroyRef, effect, inject, input, linkedSignal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Seuils } from '../../Models/alerte.model';
import { Capteur } from '../../Models/capteur.model';
import { AlerteService } from '../../Services/alerte.service';
import { Action } from '../action';
import { boundText, DROP, LimitName, LIMITS } from './limites';
import { formatMeasure } from './mesures';

type FieldName = LimitName | typeof DROP.name;

// Un champ : value est ce qui est écrit, gardé case décochée.
interface Field {
    isOn: boolean;
    value: string;
}

const FIELDS = [
    ...LIMITS.map(limit => ({ ...limit, bound: limit.isMin ? 'moins de' : 'plus de' })),
    { ...DROP, bound: 'en 30 min, perd au moins' }
];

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
    readonly fields = computed(() => this.saved() ? FIELDS.filter(({ measure }) => this.capteur().measures[measure] !== undefined) : []);

    private readonly key = computed(() => `${this.capteur().card}/${this.capteur().id}`);

    // Un texte : une relecture qui n'apporte rien ne touche pas à ce qui est en train d'être écrit ; changer de pièce, si.
    private readonly source = computed(() => JSON.stringify(this.saved()));
    readonly draft = linkedSignal<string, Record<FieldName, Field>>({
        source: this.source,
        computation: source => {
            const saved = JSON.parse(source) as Seuils | null;
            return Object.fromEntries(FIELDS.map(({ name, value }) =>
                [name, { isOn: (saved?.[name] ?? null) !== null, value: `${saved?.[name] ?? value}` }])) as Record<FieldName, Field>;
        }
    });

    readonly summary = computed(() => {
        const saved = this.saved();
        const names = new Set<string>(this.fields().filter(({ name }) => saved![name] !== null).map(({ name }) => name));
        const parts = LIMITS.filter(({ name }) => names.has(name)).map(limit => boundText(limit, saved!));
        if (names.has(DROP.name)) parts.push(`chute de ${formatMeasure('temperature', { temperature: saved!.maxDrop })} en 30 min`);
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

    change(name: FieldName, changes: Partial<Field>) {
        this.action.clear();
        this.draft.update(draft => ({ ...draft, [name]: { ...draft[name], ...changes } }));
    }

    save() {
        const saved = this.saved();
        if (!saved || !this.canSave()) return;
        const { card, id, room } = this.capteur();
        const read = (name: FieldName) => {
            // Une mesure que ce capteur n'a pas garde son seuil.
            if (!this.fields().some(field => field.name === name)) return saved[name];
            const { isOn, value } = this.draft()[name];
            return isOn ? Number(value) : null;
        };
        this.action.run(this.alerteService.save({ card, id, minTemperature: read('minTemperature'), maxTemperature: read('maxTemperature'), maxHumidity: read('maxHumidity'), maxDrop: read('maxDrop') }), () => {
            this.action.done.set(`Alertes enregistrées : ${room}.`);
            this.alerteService.reload();
        });
    }
}

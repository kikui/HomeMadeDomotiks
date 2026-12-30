import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { Capteur } from '../../Models/capteur.model';
import { AirMeasure, Prise, RegleAir } from '../../Models/prise.model';
import { Target } from '../../Models/regle.model';
import { PriseService } from '../../Services/prise.service';
import { Action } from '../action';
import { airSummary, MEASURE_NAMES, MEASURES } from './airs';

// sensor et plug : « carte/id », vides tant que rien n'est choisi.
interface Draft {
    sensor: string;
    plug: string;
    measure: AirMeasure;
    above: number;
    isEnabled: boolean;
}

interface Choice {
    key: string;
    name: string;
}

const keyOf = ({ card, id }: Target) => `${card}/${id}`;
const toTarget = (key: string): Target => {
    const [card, id] = key.split('/');
    return { card, id };
};
// Ce que la règle prévoit déjà reste proposé : une carte débranchée ne la change pas.
const withCurrent = (choices: Choice[], key?: string): Choice[] => {
    if (!key || choices.some(choice => choice.key === key)) return choices;
    const { card, id } = toTarget(key);
    return [...choices, { key, name: `${id} (carte ${card})` }];
};

// Le formulaire d'une règle d'air, que la page Règles montre à la place de ses listes.
@Component({
    selector: 'app-air',
    imports: [MatButtonModule],
    templateUrl: './air.component.html',
    styleUrls: ['../ambiances/ambiances.component.scss', './regles.component.scss']
})
export class AirComponent {

    private priseService = inject(PriseService);

    // null : une nouvelle règle.
    readonly regle = input.required<RegleAir | null>();
    readonly capteurs = input.required<Capteur[]>();
    readonly prises = input.required<Prise[]>();
    readonly action = input.required<Action>();
    // Enregistrée ou supprimée : la phrase à montrer.
    readonly saved = output<string>();
    readonly closed = output();

    readonly measures = MEASURE_NAMES.map(key => ({ key, name: MEASURES[key].name }));
    readonly confirmingRemoval = signal(false);
    // Ne dépend que de la règle ouverte : la page se relit pendant la saisie sans la défaire.
    readonly draft = linkedSignal<RegleAir | null, Draft>({
        source: this.regle,
        computation: regle => regle
            ? { sensor: keyOf(regle.sensor), plug: keyOf(regle.plug), measure: regle.measure, above: regle.above, isEnabled: regle.isEnabled }
            : { sensor: '', plug: '', measure: 'temperature', above: MEASURES.temperature.above, isEnabled: true }
    });
    readonly limits = computed(() => MEASURES[this.draft().measure]);
    private readonly current = computed(() => {
        const regle = this.regle();
        return regle?.measure === this.draft().measure ? regle : null;
    });
    // Seulement les capteurs qui donnent cette mesure, et les prises qui y servent.
    readonly sensors = computed(() => {
        const { measure } = this.draft();
        const current = this.current();
        return withCurrent(this.capteurs().filter(({ measures }) => measures[measure] !== undefined)
            .map(capteur => ({ key: keyOf(capteur), name: capteur.room })), current ? keyOf(current.sensor) : '');
    });
    readonly plugs = computed(() => {
        const current = this.current();
        return withCurrent(this.prises().filter(({ kind }) => this.limits().kinds.includes(kind)).map(prise =>
            ({ key: keyOf(prise), name: prise.room ? `${prise.name} (${prise.room})` : prise.name })), current ? keyOf(current.plug) : '');
    });
    // Le choix fait ; à défaut (rien de choisi, ou plus proposé pour cette mesure), le premier.
    readonly sensor = computed(() => this.chosen(this.sensors(), this.draft().sensor));
    readonly plug = computed(() => this.chosen(this.plugs(), this.draft().plug));
    readonly isValid = computed(() => {
        const { above } = this.draft();
        return above >= this.limits().min && above <= this.limits().max;
    });
    readonly summary = computed(() => airSummary(this.draft()));
    readonly canSave = computed(() => !!this.sensor() && !!this.plug() && this.isValid() && !this.action().busy());

    change(changes: Partial<Draft>) {
        this.draft.update(draft => ({ ...draft, ...changes }));
    }

    setMeasure(measure: AirMeasure) {
        this.change({ measure, above: this.regle()?.measure === measure ? this.regle()!.above : MEASURES[measure].above });
    }

    save() {
        if (!this.canSave()) return;
        const { measure, above, isEnabled } = this.draft();
        const regle = { sensor: toTarget(this.sensor()), plug: toTarget(this.plug()), measure, above, isEnabled };
        this.action().run(this.priseService.saveRule(this.regle()?.id ?? null, regle), () => this.saved.emit('Règle enregistrée.'));
    }

    remove() {
        const regle = this.regle();
        if (regle) this.action().run(this.priseService.removeRule(regle.id), () => this.saved.emit('Règle supprimée.'));
    }

    private chosen(choices: Choice[], key: string): string {
        return choices.some(choice => choice.key === key) ? key : choices.at(0)?.key ?? '';
    }
}

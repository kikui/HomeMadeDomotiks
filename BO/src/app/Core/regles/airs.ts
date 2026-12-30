import { AirMeasure, PriseKind, RegleAir } from '../../Models/prise.model';

interface Measure {
    // La pièce est…, et ce que dit le titre de la règle.
    name: string;
    label: string;
    unit: string;
    // Les bornes de l'API (air.model.js), et de combien la mesure redescend avant d'éteindre.
    min: number;
    max: number;
    back: number;
    // Proposé pour une nouvelle règle.
    above: number;
    // Ce qui peut s'y lancer : un déshumidificateur réchauffe la pièce.
    kinds: PriseKind[];
}

export const MEASURES: Record<AirMeasure, Measure> = {
    temperature: { name: 'trop chaude', label: 'trop chaud', unit: '°C', min: 15, max: 40, back: 1, above: 26, kinds: ['fan'] },
    humidity: { name: 'trop humide', label: 'trop humide', unit: '%', min: 30, max: 95, back: 5, above: 65, kinds: ['fan', 'dehumidifier'] }
};
export const MEASURE_NAMES = Object.keys(MEASURES) as AirMeasure[];

// Espace insécable : l'unité ne passe pas seule à la ligne.
const valueText = (value: number, measure: AirMeasure) => `${value.toLocaleString('fr-FR')}\u00a0${MEASURES[measure].unit}`;

export function airSummary({ measure, above }: Pick<RegleAir, 'measure' | 'above'>): string {
    return `S'allume au-dessus de ${valueText(above, measure)}, s'éteint à ${valueText(Math.round((above - MEASURES[measure].back) * 10) / 10, measure)}.`;
}

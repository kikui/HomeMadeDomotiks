import { Seuils } from '../../Models/alerte.model';
import { formatMeasure } from './mesures';

export type LimitName = 'minTemperature' | 'maxTemperature' | 'maxHumidity';

// Les mêmes bornes que l'API (alerte.model.js) ; value : ce que propose une case qu'on coche.
// reach : à quelle distance des mesures la courbe s'élargit encore pour montrer le seuil. Plus loin, elle s'aplatirait.
export const LIMITS = [
    { name: 'minTemperature', measure: 'temperature', label: 'Trop froid', isMin: true, unit: '°C', min: -10, max: 35, step: 0.5, value: 15, reach: 8 },
    { name: 'maxTemperature', measure: 'temperature', label: 'Trop chaud', isMin: false, unit: '°C', min: 10, max: 50, step: 0.5, value: 28, reach: 8 },
    { name: 'maxHumidity', measure: 'humidity', label: 'Trop humide', isMin: false, unit: '%', min: 20, max: 100, step: 1, value: 70, reach: 30 }
] as const;

export type Limit = (typeof LIMITS)[number];

// À part : de combien la température chute, et pas où elle est. Aucune ligne à tracer sur une courbe.
export const DROP = { name: 'maxDrop', measure: 'temperature', label: 'Fenêtre ouverte', unit: '°C', min: 1, max: 10, step: 0.5, value: 3 } as const;

// « chute de 3,0 °C en 30 min » : ce qui fait supposer une fenêtre ouverte.
export const dropBound = (maxDrop: number) => `chute de ${formatMeasure('temperature', { temperature: maxDrop })} en 30 min`;

// Juste au seuil, rien n'est dépassé, comme pour l'API.
export const isOver = ({ isMin }: Limit, value: number, threshold: number) => isMin ? value < threshold : value > threshold;

// « moins de 15,0 °C »
export const boundText = ({ name, measure, isMin }: Limit, seuils: Seuils) =>
    `${isMin ? 'moins de' : 'plus de'} ${formatMeasure(measure, { [measure]: seuils[name] })}`;

import { Extremes, History, MeasureName } from '../app/Models/capteur.model';

// Un historique d'essai, avec les extrêmes que l'API en donnerait ; les trous sont à ajouter par l'essai.
export function withExtremes<T extends Omit<History, 'extremes'>>(history: T): T & Pick<History, 'extremes'> {
    const of = (name: MeasureName): Extremes => {
        const known = history.points.flatMap(({ at, [name]: value }) => typeof value === 'number' ? [{ at, value }] : []);
        const pick = (value: number) => known.find(point => point.value === value) ?? null;
        const values = known.map(({ value }) => value);
        return { min: pick(Math.min(...values)), max: pick(Math.max(...values)), gaps: [] };
    };
    return { ...history, extremes: { temperature: of('temperature'), humidity: of('humidity'), presence: of('presence') } };
}

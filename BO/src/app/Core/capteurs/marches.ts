import { History, MeasureName, PlugRuns } from '../../Models/capteur.model';
import { formatMeasure, LABELS, Moment, overrunsText, places, toMoments } from './mesures';

// Les moments où une prise a tourné, sur l'axe du temps de l'historique (x en %).
export const moments = ({ runs }: PlugRuns, history: History): Moment[] => toMoments(runs, history);

// La mesure au début et à la fin d'un moment : « humidité de 78 % à 60 % ». Vide si moins de deux points y tombent : on n'en saurait rien.
function changeText({ start, end }: Moment, history: History, name: MeasureName): string {
    const inside = places(history).filter(({ index, x }) => x >= start && x <= end && typeof history.points[index][name] === 'number');
    if (inside.length < 2) return '';
    const text = (index: number) => formatMeasure(name, history.points[index]);
    return `${LABELS[name].toLowerCase()} de ${text(inside[0].index)} à ${text(inside.at(-1)!.index)}`;
}

// « 1 fois, 45 min, de 07:05 à 07:50 ; humidité de 78 % à 60 % pendant ce temps »
export function momentsText(all: Moment[], history: History, name: MeasureName, withDay: boolean): string {
    const change = all.length > 0 ? changeText(all.at(-1)!, history, name) : '';
    return overrunsText(all, history, withDay) + (change && ` ; ${change} pendant ce temps`);
}

// Ces prises tournaient-elles pendant ce point de l'historique, même un instant ?
export function runningAt(prises: PlugRuns[], at: string, stepMinutes: number): PlugRuns[] {
    const start = Date.parse(at);
    return prises.filter(({ runs }) => runs.some(({ from, to }) => Date.parse(from) < start + stepMinutes * 60_000 && Date.parse(to) >= start));
}

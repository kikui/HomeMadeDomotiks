import { History, MeasureName, PlugRuns } from '../../Models/capteur.model';
import { formatMeasure, LABELS, Moment, overrunsText, places } from './mesures';

// Les moments où une prise a tourné, sur l'axe du temps de l'historique (x en %).
export function moments({ runs }: PlugRuns, history: History): Moment[] {
    const start = Date.parse(history.from);
    const length = Date.parse(history.to) - start;
    const x = (at: string) => Math.min(100, Math.max(0, (Date.parse(at) - start) / length * 100));
    return runs.filter(({ to }) => Date.parse(to) >= start)
        .map(({ from, to, isNow }) => ({ start: x(from), end: x(to), isFromStart: Date.parse(from) < start, isNow }));
}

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

import { Extremes, History, MeasureName, Measures } from '../../Models/capteur.model';
import { durationText } from '../durees';

export const LABELS: Record<MeasureName, string> = { temperature: 'Température', humidity: 'Humidité', presence: 'Présence' };

const DEGREES = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Une mesure en toutes lettres, que rien ne coupe en fin de ligne ; « — » quand le capteur ne répond pas.
export function formatMeasure(name: MeasureName, measures: Measures): string {
    const value = measures[name];
    if (value === null || value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'Quelqu\'un' : 'Personne';
    return name === 'temperature' ? `${DEGREES.format(value)}\u00a0°C` : `${Math.round(value)}\u00a0%`;
}

// Temps écoulé : « 12 min », « 3 h », « 2 j ».
export function formatSince(ms: number): string {
    const minutes = Math.max(1, Math.floor(ms / 60_000));
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} j`;
}

const HOUR = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });

export const formatTime = (at: Date, withDay: boolean) => (withDay ? `${DAY.format(at)} ` : '') + HOUR.format(at);

// Les repères de l'axe du temps, à l'heure de l'appareil : chaque minuit, ou toutes les 6 h sur une journée. x en %.
export function timeTicks(from: number, to: number): { x: number; label: string }[] {
    const byDay = to - from > 2 * 86_400_000;
    const tick = new Date(from);
    tick.setHours(0, 0, 0, 0);
    const ticks = [];
    while (tick.getTime() <= to) {
        const x = (tick.getTime() - from) / (to - from) * 100;
        // Trop près d'un bord, le texte serait coupé.
        if (x > 4 && x < 96) ticks.push({ x, label: byDay ? DAY.format(tick) : `${tick.getHours()} h` });
        // Par la date et pas par une durée : un jour de changement d'heure n'a pas 24 h.
        if (byDay) tick.setDate(tick.getDate() + 1);
        else tick.setHours(tick.getHours() + 6);
    }
    return ticks;
}

// Une échelle ronde, de 3 à 5 repères, assez large pour qu'un dixième de degré ne ressemble pas à une montagne.
export function valueTicks(values: number[], minSpan: number): number[] {
    let min = Math.min(...values);
    let max = Math.max(...values);
    const missing = minSpan - (max - min);
    if (missing > 0) {
        min -= missing / 2;
        max += missing / 2;
    }
    const step = [1, 2, 5, 10, 20, 25, 50].find(s => (max - min) / s <= 3) ?? 50;
    const ticks = [];
    for (let tick = Math.floor(min / step) * step; ; tick += step) {
        ticks.push(tick);
        if (tick >= max) return ticks;
    }
}

export interface Place { index: number; x: number }

// Où tombe chaque point sur l'axe du temps, en % : au milieu de sa durée, sans dépasser maintenant.
export function places({ from, to, stepMinutes, points }: History): Place[] {
    const start = Date.parse(from);
    const end = Date.parse(to);
    return points.map(({ at }, index) => {
        const middle = Math.min(Date.parse(at) + stepMinutes * 30_000, end);
        return { index, x: Math.max(0, (middle - start) / (end - start) * 100) };
    });
}

// Les suites de points sans trou : une carte muette ou un capteur en panne coupe la courbe.
export function runs(history: History, isIn: (index: number) => boolean): Place[][] {
    const step = history.stepMinutes * 60_000;
    const all: Place[][] = [];
    let previous = -Infinity;
    for (const place of places(history)) {
        const at = Date.parse(history.points[place.index].at);
        if (!isIn(place.index)) {
            previous = -Infinity;
            continue;
        }
        if (at - previous > step) all.push([]);
        all.at(-1)!.push(place);
        previous = at;
    }
    return all;
}

// Un moment : son début et sa fin sur l'axe du temps (x en %).
export interface Moment {
    start: number;
    end: number;
    // Commencé avant la période : le vrai début est plus ancien.
    isFromStart: boolean;
    // Dure encore maintenant.
    isNow: boolean;
}

// Des moments datés (une prise en marche, une fenêtre peut-être ouverte) sur l'axe du temps de l'historique ; ceux finis avant lui n'y sont pas.
export function toMoments(times: { from: string; to: string; isNow: boolean }[], history: History): Moment[] {
    const start = Date.parse(history.from);
    const length = Date.parse(history.to) - start;
    const x = (at: string) => Math.min(100, Math.max(0, (Date.parse(at) - start) / length * 100));
    return times.filter(({ to }) => Date.parse(to) >= start)
        .map(({ from, to, isNow }) => ({ start: x(from), end: x(to), isFromStart: Date.parse(from) < start, isNow }));
}

// Un moment passé au-delà d'un seuil, et la courbe entre son début et sa fin.
export interface Overrun extends Moment {
    line: { x: number; value: number }[];
}

// Les moments où une mesure a dépassé un seuil. Entre deux points, le seuil est franchi là où la courbe le coupe ; au bord d'un trou, au bout du point.
export function overruns(history: History, name: MeasureName, threshold: number, isOver: (value: number) => boolean): Overrun[] {
    const { from, to, stepMinutes, points } = history;
    const step = stepMinutes * 60_000;
    const half = step / 2 / (Date.parse(to) - Date.parse(from)) * 100;
    const valueOf = (index: number) => points[index][name] as number;
    const all: Overrun[] = [];
    for (const run of runs(history, index => typeof points[index][name] === 'number')) {
        let current: Overrun | null = null;
        run.forEach(({ index, x }, i) => {
            const value = valueOf(index);
            const crossing = () => {
                const before = run[i - 1];
                return before.x + (threshold - valueOf(before.index)) / (value - valueOf(before.index)) * (x - before.x);
            };
            if (isOver(value)) {
                if (!current) {
                    const start = i > 0 ? crossing() : Math.max(0, x - half);
                    current = {
                        start, end: start, line: i > 0 ? [{ x: start, value: threshold }] : [],
                        isFromStart: index === 0 && Date.parse(points[0].at) - Date.parse(from) <= step, isNow: false
                    };
                    all.push(current);
                }
                current.line.push({ x, value });
                current.end = Math.min(100, x + half);
                current.isNow = index === points.length - 1 && Date.parse(points[index].at) + step >= Date.parse(to);
            } else if (current) {
                current.end = crossing();
                current.line.push({ x: current.end, value: threshold });
                current.isNow = false;
                current = null;
            }
        });
    }
    return all;
}

// « 3 fois, 2 h 10 en tout ; la dernière de 07:10 à 07:55 »
export function overrunsText(all: Moment[], { from, to }: History, withDay: boolean): string {
    const last = all.at(-1);
    if (!last) return 'jamais';
    const start = Date.parse(from);
    const length = Date.parse(to) - start;
    const time = (x: number) => formatTime(new Date(start + x / 100 * length), withDay);
    const minutes = Math.max(1, Math.round(all.reduce((sum, one) => sum + one.end - one.start, 0) / 100 * length / 60_000));
    const lasted = durationText(minutes).replaceAll(' ', '\u00a0');
    const since = last.isFromStart ? 'depuis le début de la période' : `depuis ${time(last.start)}`;
    const when = last.isNow ? `en ce moment, ${since}` : last.isFromStart ? `jusqu'à ${time(last.end)}` : `de ${time(last.start)} à ${time(last.end)}`;
    return all.length === 1 ? `1 fois, ${lasted}, ${when}` : `${all.length} fois, ${lasted} en tout ; la dernière ${when}`;
}

// « 18,2 °C à 06:40 » ; sur une semaine, « 18,2 °C, lun. 06:40 ».
export function extremeText(name: MeasureName, { at, value }: NonNullable<Extremes['min']>, withDay: boolean): string {
    return `${formatMeasure(name, { [name]: value })}${withDay ? ', ' : ' à '}${formatTime(new Date(at), withDay)}`;
}

// Les trous de mesure en toutes lettres, comme les seuils : « 2 fois, 1 h 30 en tout ; la dernière de 07:10 à 07:55 ».
export function gapsText({ gaps }: Extremes, history: History, withDay: boolean): string {
    const start = Date.parse(history.from);
    const end = Date.parse(history.to);
    const x = (at: string) => (Date.parse(at) - start) / (end - start) * 100;
    return overrunsText(gaps.map(({ from, to }) => ({
        start: x(from), end: x(to), isFromStart: Date.parse(from) <= start, isNow: Date.parse(to) >= end
    })), history, withDay);
}

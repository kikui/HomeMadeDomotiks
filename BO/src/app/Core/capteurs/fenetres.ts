import { DropTime, History } from '../../Models/capteur.model';
import { formatMeasure, Moment, overrunsText, toMoments } from './mesures';

// Les chutes de la période : celles finies avant elle n'y sont pas.
const within = (drops: DropTime[], history: History) => drops.filter(({ to }) => Date.parse(to) >= Date.parse(history.from));

// Les moments où une fenêtre a semblé ouverte, de la chute à la remontée, sur l'axe du temps de l'historique (x en %).
export const openings = (drops: DropTime[], history: History): Moment[] => toMoments(drops, history);

// « 1 fois, 50 min, de 09:05 à 09:55 ; température tombée de 19,5 °C à 16,0 °C » : la chute est celle de la dernière fois, telle que l'API l'a mesurée, pas lue sur les points montrés.
export function openingsText(drops: DropTime[], history: History, withDay: boolean): string {
    const last = within(drops, history).at(-1);
    const degrees = (temperature: number) => formatMeasure('temperature', { temperature });
    return overrunsText(openings(drops, history), history, withDay) + (last ? ` ; température tombée de ${degrees(last.high)} à ${degrees(last.low)}` : '');
}

// Une fenêtre semblait-elle ouverte pendant ce point de l'historique, même un instant ?
export function openAt(drops: DropTime[], at: string, stepMinutes: number): boolean {
    const start = Date.parse(at);
    return drops.some(({ from, to }) => Date.parse(from) < start + stepMinutes * 60_000 && Date.parse(to) >= start);
}

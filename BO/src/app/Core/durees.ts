// « 45 min », « 1 h », « 1 h 05 »
export function durationText(minutes: number): string {
    if (minutes < 60) return `${minutes} min`;
    const rest = minutes % 60;
    return `${Math.floor(minutes / 60)} h${rest > 0 ? ' ' + String(rest).padStart(2, '0') : ''}`;
}

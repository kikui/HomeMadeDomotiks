// 273 900 → « 3 j 4 h 5 min » ; les secondes ne s'affichent que la première minute.
export function formatUptime(seconds: number): string {
    if (seconds < 60) return `${Math.floor(seconds)} s`;
    const minutes = Math.floor(seconds / 60);
    const parts: [number, string][] = [
        [Math.floor(minutes / 1440), 'j'],
        [Math.floor(minutes / 60) % 24, 'h'],
        [minutes % 60, 'min']
    ];
    return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value} ${unit}`).join(' ');
}

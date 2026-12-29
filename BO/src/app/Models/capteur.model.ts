// Une mesure absente : le capteur ne l'a pas. null : il l'a, mais ne répond pas.
export interface Measures {
    presence?: boolean | null;
    // En °C.
    temperature?: number | null;
    // En %.
    humidity?: number | null;
}

export type MeasureName = keyof Measures;

// Un capteur, tel que le donne l'API (voir API/PROTOCOLE-CARTE.md).
export interface Capteur {
    // Uniques à eux deux : deux cartes peuvent avoir un capteur du même id.
    card: string;
    id: string;
    room: string;
    measures: Measures;
    // Dernière présence vue depuis le démarrage de l'API.
    presenceAt: string | null;
    isOnline: boolean;
}

export type Period = 'day' | 'week';

export interface HistoryPoint extends Measures {
    // Début du point ; il dure stepMinutes. Aucun point quand la carte se taisait.
    at: string;
}

export interface History {
    from: string;
    to: string;
    stepMinutes: number;
    points: HistoryPoint[];
}

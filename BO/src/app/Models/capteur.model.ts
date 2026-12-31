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

// Une prise de la pièce, et chaque fois qu'elle a tourné sur la période, quel que soit qui l'a allumée.
export interface PlugRuns {
    card: string;
    id: string;
    name: string;
    // from peut être plus ancien que la période ; isNow : elle tourne encore.
    runs: { from: string; to: string; isNow: boolean }[];
}

// Lus sur les points de 5 minutes, même quand l'historique en montre des moyennes.
export interface Extremes {
    // null : aucune mesure, ou la présence.
    min: { at: string; value: number } | null;
    max: { at: string; value: number } | null;
    // Capteur muet, ou qui n'arrivait pas à lire cette mesure.
    gaps: { from: string; to: string }[];
}

// Un moment où une fenêtre a semblé ouverte : la température a chuté d'un coup, et la maison l'a annoncé (alerte « fenêtre peut-être ouverte »).
export interface DropTime {
    // Du début de la chute à la remontée ; from peut être plus ancien que la période.
    from: string;
    to: string;
    // En °C : d'où la température est partie, et le plus froid.
    high: number;
    low: number;
    // Elle n'est pas remontée.
    isNow: boolean;
}

export interface RoomHistory extends History {
    plugs: PlugRuns[];
    drops: DropTime[];
}

export interface History {
    from: string;
    to: string;
    stepMinutes: number;
    points: HistoryPoint[];
    extremes: Record<MeasureName, Extremes>;
}

// Ce qui sort de l'ordinaire, tel que le donne l'API : une mesure ou un capteur (AlerteCapteur), ou une carte de lampes (AlerteCarte).
export type Alerte = AlerteCapteur | AlerteCarte;

export interface AlerteCapteur {
    card: string;
    id: string;
    room: string;
    kind: 'silent' | 'cold' | 'humid';
    // « trop humide »
    label: string;
    // « 78 %, 70 % au plus », ou null.
    detail: string | null;
    since: string;
    // Un capteur muet peut être oublié ; il revient s'il répond un jour.
    canForget: boolean;
}

// Une carte qui ne répond plus, et les lampes qu'elle emporte.
export interface AlerteCarte {
    card: string;
    id: null;
    room: null;
    kind: 'card';
    // « ne répond plus »
    label: string;
    detail: null;
    since: string;
    canForget: boolean;
    lamps: { id: string, name: string, room: string | null }[];
}

// Les seuils d'un capteur ; null : ne pas prévenir.
export interface Seuils {
    card: string;
    id: string;
    // En °C.
    minTemperature: number | null;
    // En %.
    maxHumidity: number | null;
}

export interface Alertes {
    alertes: Alerte[];
    seuils: Seuils[];
}

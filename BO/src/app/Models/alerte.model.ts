// Une mesure qui sort de l'ordinaire, telle que la donne l'API.
export interface Alerte {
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

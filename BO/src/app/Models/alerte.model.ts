// Ce qui sort de l'ordinaire, tel que le donne l'API : une mesure ou un capteur (AlerteCapteur), une carte de lampes (AlerteCarte), le robot
// ou la serrure (AlerteAppareil), une prise oubliée (AlertePrise), quelqu'un pendant une absence (AlertePassage).
export type Alerte = AlerteCapteur | AlerteCarte | AlerteAppareil | AlertePrise | AlertePassage;

export interface AlerteCapteur {
    card: string;
    id: string;
    room: string;
    kind: 'silent' | 'drop' | 'cold' | 'hot' | 'humid';
    // « trop humide », « fenêtre peut-être ouverte »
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

// Le robot bloqué ou muet, la serrure muette. Il n'y en a qu'un de chaque : rien à oublier.
export interface AlerteAppareil {
    card: null;
    id: string;
    room: null;
    kind: 'robot' | 'lock';
    // « Robot aspirateur »
    name: string;
    // « bloqué », « ne répond plus »
    label: string;
    // « brosse coincée », ou null.
    detail: string | null;
    since: string;
    canForget: false;
}

// Une prise allumée par quelqu'un, et qui tourne depuis trop longtemps.
export interface AlertePrise {
    card: string;
    id: string;
    room: string | null;
    kind: 'plug';
    // « Ventilateur »
    name: string;
    // « toujours en marche »
    label: string;
    // « à la main », « à la voix »
    detail: string;
    since: string;
    // Elle tournait déjà quand l'API l'a découverte, à `since`.
    isAtLeast: boolean;
    canForget: false;
}

// Quelqu'un vu par un capteur pendant une absence ; montré jusqu'au retour, ou jusqu'à « J'ai vu ».
export interface AlertePassage {
    card: string;
    id: string;
    room: string;
    kind: 'presence';
    // « quelqu'un est là », « quelqu'un est passé »
    label: string;
    detail: null;
    since: string;
    // Vu la dernière fois ; null : quelqu'un est là en ce moment.
    until: string | null;
    canForget: false;
}

// Les seuils d'un capteur ; null : ne pas prévenir.
export interface Seuils {
    card: string;
    id: string;
    // En °C.
    minTemperature: number | null;
    maxTemperature: number | null;
    // En %.
    maxHumidity: number | null;
    // En °C perdus en 30 minutes, comme fenêtre restée ouverte.
    maxDrop: number | null;
}

// Au bout de combien d'heures une prise allumée par quelqu'un est oubliée ; null : ne pas prévenir.
export interface SeuilPrises {
    hours: number | null;
}

// Les capteurs qui ne préviennent pas pendant une absence.
export interface Passages {
    ignored: { card: string, id: string }[];
}

export interface Alertes {
    alertes: Alerte[];
    seuils: Seuils[];
    prises: SeuilPrises;
    passages: Passages;
}

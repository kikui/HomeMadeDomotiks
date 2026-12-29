// Aujourd'hui, « HH:MM » à l'heure de la maison ; null tous les deux : sa position n'est pas réglée sur le serveur.
export interface Soleil {
    sunrise: string | null;
    sunset: string | null;
}

export interface InfoServer {
    // Secondes depuis le démarrage de l'API.
    uptime: number;
    database: 'up' | 'down';
}

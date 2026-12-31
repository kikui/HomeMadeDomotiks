// Il est toujours 14 h et quelques dans la maison des essais : personne au salon ni soirée simulée, donc aucune lampe qui s'allume seule. Le fuseau
// des essais (maison.js), et du navigateur pour ce qui dépend de l'heure de l'appareil.
const offset = 14 - new Date().getUTCHours();
// « Etc/GMT-2 » est à l'est, deux heures en avance.
const zone = offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;

module.exports = { offset, zone };

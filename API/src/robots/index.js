// Les robots aspirateurs que l'API sait piloter. La variable ROBOT choisit ; un seul par maison.
//
// Un robot est un objet avec :
//   name, isSimulated
//   read()   → { status, battery, problem }, l'état réel, le plus récent que le robot ait donné
//              status : 'cleaning' (au travail), 'returning' (rentre à la base), 'docked' (sur sa base), 'idle' (arrêté
//              ailleurs, pause comprise) ou 'error' ; battery : 0 à 100 ; problem : ce qui le bloque, en français, ou null
//   start()  nettoyer toute la maison
//   stop()   s'arrêter sur place
//   dock()   rentrer à la base
// Les quatre peuvent rendre une promesse. Un ordre déjà exécuté ne fait rien. Un ordre que le robot ne peut pas suivre se
// refuse avec fail(409, 'la raison, en français') ; toute autre erreur veut dire qu'il est injoignable.
//
// Pour un vrai robot (Dreame D10 Plus Gen 2) : une classe de plus dans ce dossier et une ligne ici. Le reste de l'API,
// le mode absence et le back-office ne changent pas.
const { SimulatedRobot } = require('./simule');

const KINDS = {
    simule: () => new SimulatedRobot(),
};

exports.createRobot = function (kind) {
    if (!Object.hasOwn(KINDS, kind)) throw new Error(`Variable ROBOT : « ${kind} » inconnu, attendu : ${Object.keys(KINDS).join(', ')}`);
    return KINDS[kind]();
};

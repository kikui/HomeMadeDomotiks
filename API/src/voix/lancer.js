// Lancer une ambiance dite à voix haute. « Mets bonne nuit » s'entend « mais bonne nuit », comme « remets bonne nuit » (mesuré) : le texte ne les
// distingue pas. L'ambiance n'est alors que proposée, et rien ne part avant qu'on ait lu son nom et confirmé.
const fail = require('../helpers/fail');
const Ambiance = require('../models/ambiance.model');

// Rend { done, missed, isDoorLocked }.
async function launch(id, by) {
    // Lu avant : le nom de ce qui se lance, même changé depuis la proposition.
    const name = await Ambiance.nameOf(id);
    const { missed, isDoorLocked } = await Ambiance.launch(id, by);
    return { done: `Ambiance « ${name} » lancée${isDoorLocked ? ', porte verrouillée' : ''}.`, missed, isDoorLocked };
}

// order : comme understand() le rend ; by : { how, user }, pour le journal. Rend ce qui est fait, ou { done, proposal } : ce que confirm() attend.
exports.answer = async ({ id, name, isUnsure }, by) => (isUnsure
    ? { done: `Lancer l’ambiance « ${name} » ? À confirmer.`, proposal: { action: 'launch', ambiance: id } }
    : launch(id, by));

// proposal : comme answer() l'a rendue, mais elle revient du navigateur.
exports.confirm = async function (proposal, by) {
    const { action, ambiance } = proposal ?? {};
    if (action !== 'launch') fail(400, "action : 'launch'");
    if (typeof ambiance !== 'string') fail(400, "ambiance : l'identifiant d'une ambiance");
    return launch(ambiance, by);
};

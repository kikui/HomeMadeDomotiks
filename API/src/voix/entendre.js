// Un enregistrement à l'ordre : écouter, comprendre, et réécouter autrement une phrase pas comprise avant de la faire redire.
const { understand } = require('./comprendre');
const { advise } = require('./conseiller');
const { guessAmbiance, guessRoomsOff, guessSwitch } = require('./rapprocher');

// Rien à deviner dans un temps, un réveil, une pause, un horaire à sauter, ni après un refus définitif. Une question, si : « est-ce que tu peux mettre
// l'ambiance sur les fils » ; rapprocher.js n'admet que cette forme-là.
const canGuess = ({ type, isFinal, isTimed, isAlarm, isPause, isSkip }) => type === 'refused' && !(isFinal || isTimed || isAlarm || isPause || isSkip);

/**
 * ear : { listen(samples, options) } ; house : { lamps, ambiances, sensors, plugs, rooms }, comme pour understand().
 * Rend { text, print, order } : ce qui a été entendu, l'empreinte de la voix et l'ordre compris, ou son refus, avec `advice` s'il y a mieux à dire.
 */
exports.hear = async function (ear, samples, house) {
    const { text, print } = await ear.listen(samples);
    const order = understand(text, house);
    // Un ordre compris n'est jamais rediscuté, un « pas » ou un « sauf » entendu non plus.
    // Sauf dans une question (« et je réveille demain ? ») : la seconde écoute n'y donne qu'une réponse, qui ne change rien.
    if (order.type !== 'refused' || (order.isFinal && !order.isAsked)) return { text, print, order };
    const again = await ear.listen(samples, { isSecond: true });
    const second = understand(again.text, house);
    // Un temps entendu ne se perd pas non plus : « éteins le salon dans une lame » ne devient jamais « éteins le salon ». Une question non
    // plus : « est-ce que le chevet est à l'humeur » ne devient jamais « allume le chevet ».
    const isAnswer = second.type === 'question';
    // Ni un réveil : « réveille-moi à guitare » n'allume rien, et un « pas de réveil » ne peut pas en régler un ; mais on en demandait peut-être l'heure.
    const isAlarm = second.type === 'alarm' && !(order.isNoAlarm && second.action === 'set');
    // Pareil pour les règles d'une pièce : un temps entendu les met en pause, il ne les reprend pas.
    const isPause = second.type === 'pause' && !((order.isNoResume || order.isTimed) && second.action === 'resume');
    // Un horaire à sauter : « pas de … demain » ne lance rien, et ne rétablit rien. « Pas de rêve demain » parlait peut-être du réveil.
    const isSkip = (second.type === 'skip' && !(order.isNoRestore && second.action === 'restore')) || (second.type === 'alarm' && second.action === 'cancel');
    const isLost = (order.isAsked && !isAnswer) || (order.isTimed && !isAnswer && !isAlarm && !isPause && second.type !== 'timer')
        || (order.isAlarm && !isAnswer && !isAlarm) || (order.isPause && !isPause) || (order.isSkip && !isSkip);
    // « Il allume la bande », puis « allume la bande » : un ordre, ou quelqu'un dont on parle ? À confirmer.
    const isUncertain = order.isTold === true && (second.type === 'lamps' || second.type === 'plugs');
    if (second.type !== 'refused' && !isLost && !isUncertain) return { text: again.text, print, order: second };
    // Ni l'une ni l'autre comprise, mais un lancement, « éteins le salon » ou « allume la bande » à peu près : proposé, jamais fait.
    const texts = [text, again.text];
    const guess = canGuess(order) && (isUncertain || canGuess(second)) ? guessAmbiance(texts, house.ambiances) ?? guessRoomsOff(texts, house) ?? guessSwitch(texts, house) : null;
    if (guess) return { text, print, order: guess };
    const advice = advise([{ ...order, text }, { ...second, text: again.text }], house);
    return { text, print, order: advice ? { ...order, advice } : order };
};

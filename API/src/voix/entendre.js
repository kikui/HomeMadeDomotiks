// Un enregistrement à l'ordre : écouter, comprendre, et réécouter autrement une phrase pas comprise avant de la faire redire.
const { understand } = require('./comprendre');

/**
 * ear : { listen(samples, options) } ; house : { lamps, ambiances, sensors }, comme pour understand().
 * Rend { text, print, order } : ce qui a été entendu, l'empreinte de la voix et l'ordre compris, ou son refus.
 */
exports.hear = async function (ear, samples, house) {
    const { text, print } = await ear.listen(samples);
    const order = understand(text, house);
    // Un ordre compris n'est jamais rediscuté, un « pas » ou un « sauf » entendu non plus.
    if (order.type !== 'refused' || order.isFinal) return { text, print, order };
    const again = await ear.listen(samples, { isSecond: true });
    const second = understand(again.text, house);
    // Un temps entendu ne se perd pas non plus : « éteins le salon dans une lame » ne devient jamais « éteins le salon ».
    return second.type === 'refused' || (order.isTimed && second.type !== 'timer') ? { text, print, order } : { text: again.text, print, order: second };
};

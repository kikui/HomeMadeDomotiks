// Vérifie ce que signe un téléphone (WebAuthn) : une clé rangée dans l'appareil, qui ne sert qu'après son empreinte, son visage ou
// son code. Le navigateur donne la clé publique et les données de l'appareil déjà lues : rien d'autre à décoder ici.
const crypto = require('node:crypto');
const fail = require('./fail');

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();

exports.createChallenge = () => crypto.randomBytes(32).toString('base64url');

function bytes(value) {
    if (typeof value !== 'string' || value === '' || value.length > 4096) fail(400, 'Réponse du téléphone illisible');
    return Buffer.from(value, 'base64url');
}

// Ce que le navigateur et l'appareil affirment tous les deux : le bon geste, le bon défi, le bon site, et la personne vérifiée.
function check({ clientDataJSON, authenticatorData }, { type, challenge, origin }) {
    const clientData = bytes(clientDataJSON);
    const device = bytes(authenticatorData);
    let client, host;
    try {
        client = JSON.parse(clientData.toString());
        host = new URL(client.origin).hostname;
    } catch {
        fail(400, 'Réponse du téléphone illisible');
    }
    if (client.type !== type || client.challenge !== challenge || client.crossOrigin === true) fail(403, 'Cette réponse ne correspond pas à la demande');
    if (origin && client.origin !== origin) fail(403, "Ce téléphone a été enregistré depuis une autre adresse de l'application");
    if (device.length < 37 || !device.subarray(0, 32).equals(sha256(host))) fail(403, 'Cette réponse vient d’un autre site');
    if (!(device[32] & USER_PRESENT) || !(device[32] & USER_VERIFIED)) fail(403, 'Le téléphone n’a pas vérifié qui le tient (empreinte, visage ou code)');
    return { origin: client.origin, signed: Buffer.concat([device, sha256(clientData)]) };
}

function readKey(der) {
    let key;
    try {
        key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    } catch {
        fail(400, 'Clé du téléphone illisible');
    }
    const { namedCurve, modulusLength } = key.asymmetricKeyDetails;
    const isKnown = (key.asymmetricKeyType === 'ec' && namedCurve === 'prime256v1') || (key.asymmetricKeyType === 'rsa' && modulusLength >= 2048);
    if (!isKnown) fail(400, 'Type de clé non pris en charge');
    return key;
}

// Une nouvelle clé : { id, publicKey, origin }, à garder. L'adresse de l'application est retenue ici, pas à configurer.
exports.readNewKey = function (source, challenge) {
    const { origin } = check(source ?? {}, { type: 'webauthn.create', challenge });
    const id = bytes(source.id).toString('base64url');
    const publicKey = bytes(source.publicKey);
    readKey(publicKey);
    return { id, publicKey: publicKey.toString('base64url'), origin };
};

// key : rendue par readNewKey. Refuse si ce téléphone n'a pas signé ce défi.
exports.verify = function (source, challenge, key) {
    const { signed } = check(source ?? {}, { type: 'webauthn.get', challenge, origin: key.origin });
    const publicKey = readKey(Buffer.from(key.publicKey, 'base64url'));
    if (!crypto.verify('sha256', signed, publicKey, bytes(source.signature))) fail(403, "Ce n'est pas le téléphone enregistré");
};

// Un refus prévu : src/app.js répond `status` et `message` tels quels.
module.exports = function fail(status, message) {
    throw Object.assign(new Error(message), { status });
};

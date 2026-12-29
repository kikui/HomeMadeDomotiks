const mongoose = require('mongoose');
const { userMapper } = require('../mappers/user.mapper');

const userSchema = new mongoose.Schema({
    uid: mongoose.Schema.ObjectId,
    pseudo: String,
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    isAdmin: { type: Boolean, default: false },
});

const User = mongoose.model('users', userSchema);

// password : déjà haché (bcrypt), jamais en clair.
User.createUser = async (email, pseudo, password, isAdmin = false) =>
    userMapper(await User.create({ email, pseudo, password, isAdmin }));

User.findAll = async () => (await User.find()).map(userMapper);

// Rend le document complet (mot de passe haché compris), ou null.
User.findUserByEmail = (email) => User.findOne({ email: String(email) });

// Le plus ancien administrateur (un _id commence par sa date de création), ou null.
User.findFirstAdmin = () => User.findOne({ isAdmin: true }).sort({ _id: 1 });

// options : { pseudo, email, isAdmin } ; un champ absent n'est pas modifié.
User.updateUser = (id, { pseudo, email, isAdmin }) =>
    User.updateOne({ _id: id }, { pseudo, email, isAdmin }, { runValidators: true });

User.deleteUser = (id) => User.deleteOne({ _id: id });

module.exports = User;

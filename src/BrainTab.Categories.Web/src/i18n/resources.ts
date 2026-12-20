import common from './locales/sr-Latn/common.json';
import errors from './locales/sr-Latn/errors.json';
import profile from './locales/sr-Latn/profile.json';
import lobby from './locales/sr-Latn/lobby.json';
import game from './locales/sr-Latn/game.json';
import review from './locales/sr-Latn/review.json';
import results from './locales/sr-Latn/results.json';
import enCommon from './locales/en/common.json';
import enErrors from './locales/en/errors.json';
import enProfile from './locales/en/profile.json';
import enLobby from './locales/en/lobby.json';
import enGame from './locales/en/game.json';
import enReview from './locales/en/review.json';
import enResults from './locales/en/results.json';

export const resources = {
  'sr-Latn': { common, errors, profile, lobby, game, review, results },
  en: {
    common: enCommon, errors: enErrors, profile: enProfile, lobby: enLobby,
    game: enGame, review: enReview, results: enResults,
  },
};

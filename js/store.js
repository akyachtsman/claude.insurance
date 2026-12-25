// store.js — tiny in-memory state shared across views within a session.
// Holds what the questionnaire produced so the summary can read it. Module
// singletons persist across hash navigations.

const state = {
  profile: null,   // { domain, answers: { [stepId]: {value, amount?, professional?} } }
  submitted: false,
};

export function setProfile(domain, answers) {
  state.profile = { domain, answers };
  state.submitted = false;
}

export function getProfile() {
  return state.profile;
}

export function hasProfile() {
  return Boolean(state.profile && state.profile.domain);
}

export function markSubmitted() {
  state.submitted = true;
}

export function isSubmitted() {
  return state.submitted;
}

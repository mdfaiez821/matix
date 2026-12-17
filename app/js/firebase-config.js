// Firebase web config — public identifiers, not secrets. Access is enforced by Firestore Security Rules.
// The project is chosen by the address the app is opened from:
//   https://matix2026.netlify.app      -> PRODUCTION (matix-prod) — real students
//   anything else (dev-- branch link, deploy previews, localhost) -> TEST (matix-test)
// So testing on the dev link can never touch real student data.
const PROD_HOST = 'matix2026.netlify.app';

const PROD = {
  apiKey: 'AIzaSyCgh1DK5qpR8WkZg05MpkUCHAi_fA6C0CQ',
  authDomain: 'matix-prod.firebaseapp.com',
  projectId: 'matix-prod',
  storageBucket: 'matix-prod.firebasestorage.app',
  messagingSenderId: '729225519746',
  appId: '1:729225519746:web:1235feb34b833d1ac68a9b',
};
const TEST = {
  apiKey: 'AIzaSyBrday2mz-SHdYNGQyS4fohynJgrel-V7U',
  authDomain: 'matix-test.firebaseapp.com',
  projectId: 'matix-test',
  storageBucket: 'matix-test.firebasestorage.app',
  messagingSenderId: '376712061262',
  appId: '1:376712061262:web:aa86be669158ea956ffe1f',
};

export const IS_PROD = typeof location !== 'undefined' && location.hostname === PROD_HOST;
export const firebaseConfig = IS_PROD ? PROD : TEST;
export const FIREBASE_ENABLED = true;

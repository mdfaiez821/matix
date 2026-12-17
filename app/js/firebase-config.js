// Firebase web config — public identifiers, not secrets. Access is enforced by Firestore Security Rules.
// TEST project (matix-test). The production project config replaces this at release (Checkpoint C).
export const firebaseConfig = {
  apiKey: 'AIzaSyBrday2mz-SHdYNGQyS4fohynJgrel-V7U',
  authDomain: 'matix-test.firebaseapp.com',
  projectId: 'matix-test',
  storageBucket: 'matix-test.firebasestorage.app',
  messagingSenderId: '376712061262',
  appId: '1:376712061262:web:aa86be669158ea956ffe1f',
};
export const FIREBASE_ENABLED = false; // switched on in Checkpoint B (login + sync)

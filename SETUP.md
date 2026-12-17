# MATIX setup (Firebase + Netlify)

1. **Admin email**: replace `pleomaxcorporation@gmail.com` in `firestore.rules` and `app/js/cloud.js` with the admin's real email (done by Claude once provided).
2. **Firestore rules**: Firebase console → Firestore Database → Rules → paste `firestore.rules` → Publish.
3. **Auth domains**: Firebase console → Authentication → Settings → Authorized domains → add `matix2026.netlify.app` and `dev--matix2026.netlify.app`.
4. **Netlify**: project `matix2026` → Link repository `mdfaiez821/matix`, production branch `main`, branch deploys `dev`.
5. **First admin sign-in**: open the site → Lecturer / admin → enter admin email + new password → *Create staff account* → click the email link → sign in.
6. **Admin checks**: Rules test (all PASS) → Semester (set name) → Class setup → Lecturers → Students (import list).

Students sign in with their matric number only (password = matric, D17-04).
Firebase limits new accounts to ~100/hour per network; extra students get their account at first sign-in.
If a student is ever locked out (someone else created the account first), delete that user in Firebase console → Authentication, then the student signs in again.


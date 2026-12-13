export const DMI_HS_UPDATER_CONFIG = Object.freeze({
  firebase: Object.freeze({
    apiKey: "AIzaSyCH9HUM8OKueyyF-LcluFn56_37nd7cdVA",
    authDomain: "dmi-hs.firebaseapp.com",
    projectId: "dmi-hs",
    storageBucket: "dmi-hs.firebasestorage.app",
    messagingSenderId: "550545465311",
    appId: "1:550545465311:web:3af1dbefa5ee076f602e6a"
  }),
  functionsRegion: "asia-southeast1",

  // Google Group used as the Play closed-testing list, e.g.
  // "https://groups.google.com/g/dmi-hs-testers". Empty hides the "Join" step
  // (use this when testers are added from the CSV export instead).
  testerGroupUrl: "https://groups.google.com/g/dmi-tester",

  // Leave empty until a reCAPTCHA Enterprise site key is registered for
  // admepls.github.io in Firebase App Check.
  appCheckSiteKey: ""
});

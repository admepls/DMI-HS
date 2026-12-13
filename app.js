import { initializeApp } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js";
import {
  getFunctions,
  httpsCallable
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-functions.js";
import {
  ReCaptchaEnterpriseProvider,
  initializeAppCheck
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-app-check.js";
import { DMI_HS_UPDATER_CONFIG as config } from "./config.js?v=7";
import { getFirmwareTarget } from "./functions/firmware-targets.mjs?v=1";

const browserNotice = document.getElementById("browser-notice");
const releaseError = document.getElementById("release-error");
const releaseVersion = document.getElementById("release-version");
const releasePublished = document.getElementById("release-published");
const releaseState = document.getElementById("release-state");
const releaseTarget = document.getElementById("release-target");
const hardwareSelect = document.getElementById("hardware-select");
const hardwareDescription = document.getElementById("hardware-description");
const boardChip = document.getElementById("board-chip");
const operations = document.getElementById("operations");
const fullInstaller = document.getElementById("full-install-button");
const fullAction = fullInstaller?.querySelector('[slot="activate"]');
const signedOutControls = document.getElementById("signed-out-controls");
const signedInControls = document.getElementById("signed-in-controls");
const signInButton = document.getElementById("sign-in-button");
const signOutButton = document.getElementById("sign-out-button");
const prepareButton = document.getElementById("prepare-button");
const identityMark = document.getElementById("identity-mark");
const identityName = document.getElementById("identity-name");
const identityEmail = document.getElementById("identity-email");
const accessStatus = document.getElementById("access-status");
const authStep = document.getElementById("step-auth");
const connectStep = document.getElementById("step-connect");
const flashStep = document.getElementById("step-flash");
const authStepState = document.getElementById("step-auth-state");
const connectStepState = document.getElementById("step-connect-state");
const flashStepState = document.getElementById("step-flash-state");
const flashProtocol = document.getElementById("flash-protocol");
const flashProtocolStatus = document.getElementById("flash-protocol-status");
const testerButton = document.getElementById("tester-request-button");
const testerStatus = document.getElementById("tester-status");
const testerGroupStep = document.getElementById("tester-group-step");
const testerGroupLink = document.getElementById("tester-group-link");

let currentUser = null;
let releaseIsReady = false;
let accessExpiresAt = 0;
let prepareRetryAt = 0;
let authBusy = false;
let flashPhase = "idle";
let selectedTargetId = "";
let activeInstallDialog = null;
const generatedManifestUrls = [];

const firebaseApp = initializeApp(config.firebase);
if (typeof config.appCheckSiteKey === "string" && config.appCheckSiteKey.trim()) {
  initializeAppCheck(firebaseApp, {
    provider: new ReCaptchaEnterpriseProvider(config.appCheckSiteKey.trim()),
    isTokenAutoRefreshEnabled: true
  });
}
const auth = getAuth(firebaseApp);
const functions = getFunctions(firebaseApp, config.functionsRegion);
const getProtectedRelease = httpsCallable(functions, "getFirmwareRelease", {
  timeout: 30000
});
const reportSuccessfulInstall = httpsCallable(functions, "recordFirmwareInstall", {
  timeout: 30000
});
const registerTester = httpsCallable(functions, "requestTesterAccess", {
  timeout: 30000
});

const INSTALL_REPORTS_STORAGE_KEY = "dmiHsPendingInstallReportsV1";
let preparedReleaseContext = null;
let pendingInstallAttempt = null;
let installReportFlushInFlight = false;
let installReportRetryAt = 0;
let pendingInstallReportsMemory = [];

function showBrowserWarning() {
  if (!browserNotice) return;
  const serialUnavailable = !("serial" in navigator);
  browserNotice.hidden = window.isSecureContext && !serialUnavailable;
}

function setAccessStatus(message, kind = "neutral") {
  if (!accessStatus) return;
  accessStatus.textContent = message;
  accessStatus.dataset.kind = kind;
}

function setStepState(step, stateElement, mode, label) {
  if (!step) return;
  step.classList.remove("is-active", "is-complete", "is-locked", "is-error");
  step.classList.add(`is-${mode}`);
  if (stateElement) stateElement.textContent = label;
}

function syncWorkflowState() {
  if (flashPhase === "complete") {
    setStepState(authStep, authStepState, "complete", "Access verified");
    setStepState(connectStep, connectStepState, "complete", "Board connected");
    setStepState(flashStep, flashStepState, "complete", "Installation complete");
    return;
  }
  if (flashPhase === "error") {
    setStepState(authStep, authStepState, "complete", "Access verified");
    setStepState(connectStep, connectStepState, "complete", "Board connected");
    setStepState(flashStep, flashStepState, "error", "Installer stopped");
    return;
  }
  if (flashPhase === "armed" || flashPhase === "live") {
    setStepState(authStep, authStepState, "complete", "Access verified");
    setStepState(connectStep, connectStepState, "complete", "Board selected");
    setStepState(
      flashStep,
      flashStepState,
      "active",
      flashPhase === "live" ? "Flashing in progress" : "Installer opening"
    );
    return;
  }

  if (!releaseIsReady) {
    setStepState(
      authStep,
      authStepState,
      currentUser ? "complete" : "active",
      currentUser ? "Account approved" : "Sign in required"
    );
    setStepState(
      connectStep,
      connectStepState,
      currentUser ? "active" : "locked",
      currentUser ? "Prepare firmware" : "Complete step 1"
    );
    setStepState(flashStep, flashStepState, "locked", "Waiting for connection");
    return;
  }

  setStepState(authStep, authStepState, "complete", "Access ready");

  setStepState(connectStep, connectStepState, "active", "Ready to connect");
  setStepState(flashStep, flashStepState, "locked", "Waiting for connection");
}

function setFlashPhase(phase, message) {
  flashPhase = phase;
  if (flashProtocol) {
    flashProtocol.classList.toggle("is-live", phase === "armed" || phase === "live");
    flashProtocol.classList.toggle("is-complete", phase === "complete");
  }
  if (flashProtocolStatus && message) flashProtocolStatus.textContent = message;
  syncHardwareControls();
  syncWorkflowState();
}

function hasOpenInstallDialog() {
  return Boolean(activeInstallDialog?.isConnected);
}

function syncHardwareControls() {
  const busy = authBusy || hasOpenInstallDialog();
  if (hardwareSelect) hardwareSelect.disabled = busy;
  if (signOutButton) signOutButton.disabled = busy;
  if (prepareButton && busy) prepareButton.disabled = true;
  if (fullAction) fullAction.disabled = !releaseIsReady || busy;
}

function changeHardware() {
  if (authBusy || hasOpenInstallDialog()) {
    if (hardwareSelect) hardwareSelect.value = selectedTargetId;
    return;
  }
  const target = getFirmwareTarget(hardwareSelect?.value);
  selectedTargetId = target?.id || "";
  preparedReleaseContext = null;
  pendingInstallAttempt = null;
  hideReleaseError();
  lockRelease(currentUser
    ? "Hardware selection changed. Prepare the matching firmware before installing."
    : "Select your hardware, then sign in to prepare its firmware.");
  clearInstallerManifests();
  if (releaseVersion) releaseVersion.textContent = "Protected";
  if (releasePublished) releasePublished.textContent = "—";
  if (releaseTarget) releaseTarget.textContent = target
    ? `${target.label} / ${target.memory}`
    : "Select hardware";
  if (boardChip) boardChip.textContent = target?.chipFamily || "ESP32";
  if (hardwareDescription) hardwareDescription.textContent = target?.id === "n16r8"
    ? "Recommended: 16 MB flash and 8 MB octal PSRAM. Connects to the router by Wi-Fi or LAN (W5500). Confirm N16R8 on the module; other ESP32-S3 variants are not supported by this release."
    : target
      ? "Classic ESP32 (WROOM) with 4 MB flash: LAN only. Connect a W5500 Ethernet module to reach the router; Wi-Fi is used only for the setup/recovery hotspot. This firmware is not for ESP32-S3."
      : "Check the module marking before selecting. ESP32-S3 N16R8 is our recommended hardware. Classic ESP32 (WROOM) works on LAN only.";
  refreshAccessClock();
}

function hideReleaseError() {
  if (releaseError) releaseError.hidden = true;
}

function showReleaseError(message) {
  if (!releaseError) return;
  releaseError.textContent = message;
  releaseError.hidden = false;
}

function requireSignedStorageUrl(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(fieldName + " is missing.");
  }
  const parsed = new URL(value);
  const signedStorageHost =
    parsed.hostname === "storage.googleapis.com" ||
    parsed.hostname.endsWith(".storage.googleapis.com");
  if (parsed.protocol !== "https:" || !signedStorageHost) {
    throw new Error(fieldName + " is not a protected Storage URL.");
  }
  return parsed.href;
}

class ReleaseTargetError extends Error {}

function validateRelease(value, requestedTargetId) {
  if (!value || typeof value !== "object") {
    throw new Error("The protected release response is invalid.");
  }
  if (typeof value.version !== "string" || value.version.trim() === "") {
    throw new Error("The protected release has no version.");
  }
  const target = getFirmwareTarget(requestedTargetId);
  const legacyClassic = target?.id === "esp32" &&
    value.target === undefined && value.chipFamily === undefined;
  if (!target || (!legacyClassic &&
      (value.target !== target.id || value.chipFamily !== target.chipFamily))) {
    throw new ReleaseTargetError(
      "The server did not return firmware for the selected hardware. Nothing will be flashed. Contact the operator to update the release backend."
    );
  }
  if (!value.files || typeof value.files !== "object") {
    throw new Error("The protected release has no file list.");
  }
  const expiresAt = Date.parse(value.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error("The protected release expired before it could be prepared.");
  }
  const grantId = typeof value.grantId === "string" ? value.grantId.trim() : "";
  if (!/^\d{8}-[0-9a-f-]{36}$/i.test(grantId)) {
    throw new Error("The protected release has no installation grant.");
  }

  return {
    target: target.id,
    chipFamily: target.chipFamily,
    version: value.version.trim(),
    published:
      typeof value.published === "string" && value.published.trim()
        ? value.published.trim()
        : "Not specified",
    expiresAt,
    grantId,
    remaining: value.remaining || {},
    // Every part the selected target flashes must come back signed (classic ESP32 adds spiffs).
    files: Object.fromEntries(Object.keys(target.files).map(
      (name) => [name, requireSignedStorageUrl(value.files[name], name)]
    ))
  };
}

function createAttemptId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2);
  return `${Date.now().toString(36)}-${random}-${random}`;
}

function normalizePendingReports(reports) {
  const unique = new Map();
  for (const report of reports) {
    if (!report || typeof report !== "object" || !report.attemptId) continue;
    unique.set(report.attemptId, report);
  }
  return [...unique.values()].slice(-20);
}

function readPendingInstallReports() {
  let stored = [];
  try {
    const parsed = JSON.parse(
      localStorage.getItem(INSTALL_REPORTS_STORAGE_KEY) || "[]"
    );
    if (Array.isArray(parsed)) stored = parsed;
  } catch {
    stored = [];
  }
  return normalizePendingReports([...stored, ...pendingInstallReportsMemory]);
}

function writePendingInstallReports(reports) {
  const normalized = normalizePendingReports(reports);
  pendingInstallReportsMemory = normalized;
  try {
    localStorage.setItem(INSTALL_REPORTS_STORAGE_KEY, JSON.stringify(normalized));
    pendingInstallReportsMemory = [];
  } catch {
    // Some private browsing modes disable localStorage. The in-memory copy
    // still permits an immediate report while this page remains open.
  }
}

function queueSuccessfulInstall(attempt) {
  writePendingInstallReports([
    ...readPendingInstallReports(),
    { ...attempt, finishedAtMs: Date.now() }
  ]);
  setFlashPhase("complete", "Installation complete. DMI-HS is ready on this ESP32.");
  setAccessStatus("Installation succeeded. Recording the result...", "ready");
  void flushPendingInstallReports();
}

function isPermanentInstallReportError(error) {
  if (error?.code === "functions/resource-exhausted" && error?.details?.retryable === true) {
    return false;
  }
  return new Set([
    "functions/invalid-argument",
    "functions/permission-denied",
    "functions/failed-precondition",
    "functions/resource-exhausted"
  ]).has(typeof error?.code === "string" ? error.code : "");
}

async function flushPendingInstallReports() {
  if (installReportFlushInFlight || !currentUser || Date.now() < installReportRetryAt) return;
  installReportFlushInFlight = true;
  const reportingUid = currentUser.uid;
  const remaining = [];

  try {
    const reports = readPendingInstallReports();
    for (const [index, report] of reports.entries()) {
      if (report.uid !== reportingUid) {
        remaining.push(report);
        continue;
      }
      try {
        const response = await reportSuccessfulInstall({
          grantId: report.grantId,
          attemptId: report.attemptId,
          operation: report.operation
        });
        const total = Number(response?.data?.counts?.total);
        const totalText = Number.isFinite(total) ? ` Total recorded: ${total}.` : "";
        setAccessStatus("Installation succeeded and was recorded." + totalText, "ready");
      } catch (error) {
        console.warn("Successful installation report was not accepted", error);
        if (error?.code === "functions/resource-exhausted" && error?.details?.retryable === true) {
          const seconds = Number(error.details.retryAfterSeconds);
          const waitSeconds = Number.isFinite(seconds) ? Math.min(86400, Math.max(1, seconds)) : 60;
          installReportRetryAt = Date.now() + waitSeconds * 1000;
          remaining.push(report, ...reports.slice(index + 1));
          setAccessStatus("Installation succeeded. Recording is rate-limited; the report is saved for a later retry.", "ready");
          break;
        }
        if (!isPermanentInstallReportError(error)) remaining.push(report);
      }
    }
    writePendingInstallReports(remaining);
  } finally {
    installReportFlushInFlight = false;
  }
}

function armInstallAttempt(operation) {
  if (!releaseIsReady || !currentUser || !preparedReleaseContext || hasOpenInstallDialog()) return;
  pendingInstallAttempt = {
    attemptId: createAttemptId(),
    grantId: preparedReleaseContext.grantId,
    operation,
    uid: currentUser.uid,
    version: preparedReleaseContext.version
  };
  setFlashPhase(
    "armed",
    "Installer opening. Select the correct COM port, then follow the BOOT sequence."
  );
}

function watchInstallDialog(dialog) {
  if (!(dialog instanceof HTMLElement) || dialog.tagName !== "EWT-INSTALL-DIALOG") {
    return;
  }
  const attempt = pendingInstallAttempt;
  pendingInstallAttempt = null;
  if (!attempt) return;
  activeInstallDialog = dialog;

  let finished = false;
  let pollId = 0;
  let lastState = "";
  setFlashPhase("live", "Hold BOOT and tap RESET/EN when preparation begins.");
  const inspect = () => {
    const state = dialog._installState?.state;
    const normalizedState = typeof state === "string" ? state.toLowerCase() : "";
    if (normalizedState && normalizedState !== lastState) {
      lastState = normalizedState;
      if (normalizedState.includes("eras")) {
        setFlashPhase("live", "Erasing started. Release BOOT and keep USB connected.");
      } else if (
        normalizedState.includes("writ") ||
        normalizedState.includes("install") ||
        normalizedState.includes("flash")
      ) {
        setFlashPhase("live", "Writing DMI-HS. Keep the USB cable connected.");
      } else if (
        normalizedState.includes("prepar") ||
        normalizedState.includes("connect") ||
        normalizedState.includes("initial")
      ) {
        setFlashPhase("live", "Hold BOOT and tap RESET/EN now.");
      }
    }
    if (normalizedState === "finished" && !finished) {
      finished = true;
      queueSuccessfulInstall(attempt);
    }
    if (normalizedState === "error") {
      setFlashPhase("error", "Installation stopped. Keep the board connected and try again.");
    } else if (!dialog.isConnected && normalizedState !== "finished") {
      setFlashPhase("idle", "The installer closed. Connect again when you are ready.");
    }
    if (!dialog.isConnected && activeInstallDialog === dialog) {
      activeInstallDialog = null;
      syncHardwareControls();
      refreshAccessClock();
    }
    if (normalizedState === "finished" || normalizedState === "error" || !dialog.isConnected) {
      clearInterval(pollId);
    }
  };
  pollId = window.setInterval(inspect, 250);
  dialog.addEventListener("closed", () => {
    if (activeInstallDialog === dialog) activeInstallDialog = null;
    inspect();
    syncHardwareControls();
    refreshAccessClock();
  }, { once: true });
  inspect();
}

const installDialogObserver = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches("ewt-install-dialog")) watchInstallDialog(node);
      node.querySelectorAll?.("ewt-install-dialog").forEach(watchInstallDialog);
    }
  }
});
if (document.body) {
  installDialogObserver.observe(document.body, { childList: true, subtree: true });
}

function createInstallerManifest(release) {
  const target = getFirmwareTarget(release.target);
  if (!target || target.chipFamily !== release.chipFamily) {
    throw new ReleaseTargetError("The firmware hardware target is invalid.");
  }
  const manifest = {
    name: `DMI-HS ${target.label}`,
    version: release.version,
    new_install_prompt_erase: true,
    new_install_improv_wait_time: 0,
    builds: [
      {
        chipFamily: target.chipFamily,
        improv: false,
        parts: Object.entries(target.offsets).map(([key, offset]) => ({
          path: release.files[key],
          offset
        }))
      }
    ]
  };
  const blob = new Blob([JSON.stringify(manifest)], {
    type: "application/json"
  });
  const url = URL.createObjectURL(blob);
  generatedManifestUrls.push(url);
  return url;
}

function clearInstallerManifests() {
  generatedManifestUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  if (fullInstaller) fullInstaller.manifest = "";
  fullInstaller?.removeAttribute("manifest");
}

function syncFlashActions() {
  syncHardwareControls();
  syncWorkflowState();
}

function lockRelease(message, stateText = "Access locked") {
  releaseIsReady = false;
  accessExpiresAt = 0;
  if (flashPhase !== "live") {
    setFlashPhase("idle", "The BOOT sequence activates when the installer opens.");
  }
  // ESP Web Tools can read its manifest again while completing/closing a
  // successful installation. Keep the local blob URLs alive until a new
  // release replaces them or this page unloads. The flash actions are disabled
  // below, and the Storage URLs inside the manifest still expire server-side.
  operations?.classList.add("operations-locked");
  if (releaseState) {
    releaseState.textContent = stateText;
    releaseState.classList.remove("ready", "failed");
  }
  syncFlashActions();
  if (message) setAccessStatus(message);
}

function formatWait(totalSeconds) {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  if (seconds < 60) return seconds + "s";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes + "m";
  return Math.ceil(minutes / 60) + "h";
}

function refreshAccessClock() {
  const now = Date.now();
  if (releaseIsReady && accessExpiresAt <= now) {
    lockRelease("Secure access expired. Prepare the installer again.", "Access expired");
  }

  if (releaseIsReady && releaseState) {
    const remaining = Math.max(0, Math.ceil((accessExpiresAt - now) / 1000));
    releaseState.textContent = "Ready | expires in " + formatWait(remaining);
  }

  if (!prepareButton || !currentUser || authBusy || hasOpenInstallDialog() || releaseIsReady) return;
  if (prepareRetryAt > now) {
    const remaining = Math.ceil((prepareRetryAt - now) / 1000);
    prepareButton.disabled = true;
    prepareButton.textContent = "Try again in " + formatWait(remaining);
  } else {
    prepareRetryAt = 0;
    prepareButton.disabled = !getFirmwareTarget(selectedTargetId);
    prepareButton.textContent = selectedTargetId
      ? "Prepare protected firmware"
      : "Select hardware first";
  }
}

function setAuthBusy(busy) {
  authBusy = busy;
  if (signInButton) signInButton.disabled = busy;
  if (signOutButton) signOutButton.disabled = busy;
  if (prepareButton && busy) prepareButton.disabled = true;
  syncHardwareControls();
  refreshAccessClock();
}

function describeFirebaseError(error) {
  if (error instanceof ReleaseTargetError) return error.message;
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "auth/popup-closed-by-user") return "Sign-in was cancelled.";
  if (code === "auth/popup-blocked") return "Allow the Google sign-in popup and try again.";
  if (code === "auth/unauthorized-domain") {
    return "This GitHub Pages domain is not authorized in Firebase Authentication.";
  }
  if (code === "functions/unauthenticated") return "Your sign-in expired. Sign in again.";
  if (code === "functions/permission-denied") {
    return "This Google account is not approved for firmware access.";
  }
  if (code === "functions/resource-exhausted") {
    const retryAfter = Number(error?.details?.retryAfterSeconds) || 3600;
    prepareRetryAt = Date.now() + retryAfter * 1000;
    return "The installer request limit was reached. Try again in " +
      formatWait(retryAfter) + ".";
  }
  if (code === "functions/failed-precondition") {
    return typeof error.message === "string" ? error.message : "Secure access is not ready.";
  }
  return "Secure firmware access could not be prepared. Try again later.";
}

async function signIn() {
  hideReleaseError();
  setAuthBusy(true);
  setAccessStatus("Opening Google sign-in...");
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await signInWithPopup(auth, provider);
  } catch (error) {
    const message = describeFirebaseError(error);
    setAccessStatus(message, "error");
    showReleaseError(message);
  } finally {
    setAuthBusy(false);
  }
}

async function signOutCurrentUser() {
  setAuthBusy(true);
  try {
    await signOut(auth);
  } finally {
    setAuthBusy(false);
  }
}

async function prepareInstaller() {
  const target = getFirmwareTarget(selectedTargetId);
  if (!currentUser || authBusy || hasOpenInstallDialog() || !target) return;
  const requestingUid = currentUser.uid;
  preparedReleaseContext = null;
  pendingInstallAttempt = null;
  hideReleaseError();
  setAuthBusy(true);
  if (prepareButton) {
    prepareButton.disabled = true;
    prepareButton.textContent = "Preparing protected files...";
  }
  if (releaseState) releaseState.textContent = "Checking access";
  setAccessStatus("Verifying account and request quota...");

  try {
    const response = await getProtectedRelease({ target: target.id });
    const release = validateRelease(response.data, target.id);
    await customElements.whenDefined("esp-web-install-button");
    if (currentUser?.uid !== requestingUid || selectedTargetId !== target.id) {
      lockRelease("Account or hardware changed. Prepare the installer again.");
      return;
    }
    clearInstallerManifests();

    const fullManifestUrl = createInstallerManifest(release);

    if (fullInstaller) fullInstaller.manifest = fullManifestUrl;
    preparedReleaseContext = {
      grantId: release.grantId,
      version: release.version,
      target: release.target
    };
    releaseIsReady = true;
    accessExpiresAt = release.expiresAt;
    operations?.classList.remove("operations-locked");
    if (releaseVersion) releaseVersion.textContent = release.version;
    if (releasePublished) releasePublished.textContent = release.published;
    if (releaseState) releaseState.classList.add("ready");
    const hourRemaining = Number(release.remaining.userHour);
    const quotaText = Number.isFinite(hourRemaining)
      ? " " + hourRemaining + " preparation(s) remain this hour."
      : "";
    setAccessStatus(`${target.label} firmware access is ready.` + quotaText, "ready");
    if (prepareButton) {
      prepareButton.disabled = true;
      prepareButton.textContent = "Installer ready";
    }
    syncFlashActions();
    refreshAccessClock();
  } catch (error) {
    lockRelease("", "Access denied");
    if (releaseState) releaseState.classList.add("failed");
    const message = describeFirebaseError(error);
    setAccessStatus(message, "error");
    showReleaseError(message);
  } finally {
    setAuthBusy(false);
  }
}

function setTesterStatus(message, kind = "neutral") {
  if (!testerStatus) return;
  testerStatus.textContent = message;
  testerStatus.dataset.kind = kind;
}

function describeTesterError(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "functions/unauthenticated") return "Your sign-in expired. Sign in again.";
  if (code === "functions/resource-exhausted") {
    return "Too many requests from this network. Try again later.";
  }
  if (code === "functions/failed-precondition" && typeof error.message === "string") {
    return error.message;
  }
  return "Tester registration is unavailable. Try again later.";
}

async function requestTesterAccess() {
  if (authBusy || !testerButton) return;
  if (!auth.currentUser) await signIn();
  const user = auth.currentUser;
  if (!user) {
    setTesterStatus("Sign in with Google to register.", "error");
    return;
  }
  testerButton.disabled = true;
  setTesterStatus("Saving your request...");
  try {
    const response = await registerTester();
    setTesterStatus(
      (response.data?.alreadyRequested ? "Already registered: " : "Registered: ") +
        user.email + ". You will be added to the tester list.",
      "ready"
    );
  } catch (error) {
    setTesterStatus(describeTesterError(error), "error");
  } finally {
    testerButton.disabled = false;
  }
}

function showTesterGroup() {
  const url = typeof config.testerGroupUrl === "string" ? config.testerGroupUrl.trim() : "";
  if (!testerGroupStep || !testerGroupLink || !url.startsWith("https://groups.google.com/")) return;
  testerGroupLink.href = url;
  testerGroupStep.hidden = false;
}

onAuthStateChanged(auth, (user) => {
  currentUser = user;
  preparedReleaseContext = null;
  pendingInstallAttempt = null;
  hideReleaseError();
  lockRelease("");
  prepareRetryAt = 0;

  if (user) {
    if (signedOutControls) signedOutControls.hidden = true;
    if (signedInControls) signedInControls.hidden = false;
    const name = user.displayName || "Signed-in account";
    if (identityName) identityName.textContent = name;
    if (identityEmail) identityEmail.textContent = user.email || "Verified Firebase user";
    if (identityMark) identityMark.textContent = name.trim().charAt(0).toUpperCase() || "A";
    if (releaseState) releaseState.textContent = "Access locked";
    setAccessStatus("Account approved. Continue to step 2 to prepare the firmware.", "ready");
    void flushPendingInstallReports();
  } else {
    if (signedOutControls) signedOutControls.hidden = false;
    if (signedInControls) signedInControls.hidden = true;
    if (releaseVersion) releaseVersion.textContent = "Protected";
    if (releasePublished) releasePublished.textContent = "—";
    if (releaseState) releaseState.textContent = "Sign in required";
    if (prepareButton) {
      prepareButton.disabled = true;
      prepareButton.textContent = "Prepare protected firmware";
    }
    setAccessStatus("Authentication is required before flashing.");
  }
  if (testerButton) testerButton.textContent = user ? "Register as a tester" : "Register with Google";
  setTesterStatus(user
    ? `Saves ${user.email || "your Google email"} for the tester list.`
    : "Signs you in, then saves your Google email for the tester list.");
  setAuthBusy(false);
  refreshAccessClock();
  syncWorkflowState();
});

signInButton?.addEventListener("click", signIn);
signOutButton?.addEventListener("click", signOutCurrentUser);
prepareButton?.addEventListener("click", prepareInstaller);
hardwareSelect?.addEventListener("change", changeHardware);
fullAction?.addEventListener("click", () => armInstallAttempt("full-install"));
testerButton?.addEventListener("click", requestTesterAccess);
window.addEventListener("beforeunload", clearInstallerManifests);

showBrowserWarning();
showTesterGroup();
changeHardware();
syncFlashActions();
syncWorkflowState();
setInterval(refreshAccessClock, 1000);
setInterval(() => void flushPendingInstallReports(), 30000);

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	app,
	BrowserWindow,
	clipboard,
	ipcMain,
	Menu,
	nativeImage,
	session,
	shell,
	Tray,
} from "electron";
import { ShortcutBinding } from "../src/lib/shortcuts";
import {
	type AboutFacts,
	COPYRIGHT,
	formatAboutDetail,
	PRODUCT_NAME,
	usesNativeAboutPanel,
} from "./about";
import { flushChatPersistence } from "./ai-edition/chat-service";
import { AppSettingsStore } from "./app-settings";
import { bringToFront } from "./bringToFront";
import { parseCliArgs } from "./cli/args";
import { runCli } from "./cli/cliMain";
import { disableHttpCacheForDevServer } from "./dev-http-cache";
import { mainLogFile } from "./diagnostics/main-log-file";
import { buildEditMenuSubmenu, type EditorUndoRedoChannel, routeEditorUndoRedo } from "./edit-menu";
import {
	isGlobalShortcutAvailable,
	loadAndRegisterGlobalShortcut,
	registerOpenAppShortcut,
	unregisterAllGlobalShortcuts,
} from "./globalShortcut";
import { mainT, setMainLocale } from "./i18n";
import { getInstallChannel } from "./install-channel";
import {
	exportDiagnosticFile,
	getSelectedDesktopSource,
	registerIpcHandlers,
} from "./ipc/handlers";
import { isOnlyLingeringOverlay } from "./lingeringOverlay";
import { installMainProcessErrorGuards } from "./main-process-errors";
import { serveAppChannel } from "./mcp/app-channel";
import { showMessageBoxOver } from "./messageBox";
import {
	registerPermissionsIpc,
	showPermissionsWindow,
	showPermissionsWindowIfNeeded,
} from "./permissions";
import { describeChildProcessGone, describeRenderProcessGone } from "./processGoneLog";
import { setDisplaySleepBlocked } from "./recording/displaySleepBlocker";
import { RecordingsDirManager } from "./recording/recordingsDirManager";
import { offersStarPrompt, REPO_URL, storeReviewUrl } from "./star-prompt";
import { registerSttIpc, shutdownStt } from "./stt";
import { configureWaylandSupport } from "./wayland";
import {
	createCountdownOverlayWindow,
	createEditorWindow,
	createHudOverlayWindow,
	createNotesWindow,
	createSourceSelectorWindow,
	getCameraPreviewWindow,
} from "./windows";
import { isWindowsUpdatePending } from "./windows-update";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// CLI mode: `openscreen export|record|info|help ...` runs headless without
// HUD/tray/menu. Parsed before any GUI side effects; see electron/cli/.
const cliCommand = parseCliArgs(process.argv, app.isPackaged ? 1 : 2);

// This CLI flag selects a source index, not the X server GTK should connect to.
if (process.platform === "linux" && cliCommand?.kind === "record") {
	app.commandLine.removeSwitch("display");
}

// CLI runs skip the single-instance lock so `openscreen export/record` works
// while the GUI app is open. They share its userData, but not its Chromium
// profile: runCli gives each run its own sessionData (see cli/sessionData.ts).
const hasSingleInstanceLock = cliCommand ? false : app.requestSingleInstanceLock();

// On every app launch, not only under OPENSCREEN_DIAGNOSTIC: a user who saves a
// bundle from the tray started the app where no such variable can be set. Installed
// here, before anything below logs. Only the instance holding the lock writes, so a
// second launch never rotates the file under the running one, and never in a CLI run,
// whose stdout is its own protocol.
if (hasSingleInstanceLock) {
	// The lock is per userData, but macOS's default logs folder is per app name: an
	// instance on another userData gets its own folder, or two would share one file.
	const userData = app.getPath("userData");
	if (userData === path.join(app.getPath("appData"), app.getName())) {
		app.setAppLogsPath();
	} else {
		app.setAppLogsPath(path.join(userData, "logs"));
	}
	mainLogFile.install(app.getPath("logs"), `launch ${app.getVersion()} pid ${process.pid}`);
}

// Use Screen & System Audio Recording permissions instead of the CoreAudio Tap API on macOS.
// Tap needs NSAudioCaptureUsageDescription in the parent app's Info.plist, which breaks when
// running from a terminal/IDE during dev.
if (process.platform === "darwin") {
	app.commandLine.appendSwitch("disable-features", "MacCatapLoopbackAudioForScreenShare");
}

// Keep the session default while allowing explicit Xwayland launches.
if (process.platform === "linux") {
	configureWaylandSupport(app.commandLine, process.env);
}

disableHttpCacheForDevServer(app.commandLine, process.env);

installMainProcessErrorGuards();

const recordingsDirManager = new RecordingsDirManager(app.getPath("userData"), () => isRecording);

export const DEFAULT_RECORDINGS_DIR = recordingsDirManager.defaultDir;

// Mutable: reassigned by setRecordingsDir() when the user picks another folder.
// `handlers.ts` imports this as a live named binding, so every call site there
// sees the change immediately, with no restart.
export let RECORDINGS_DIR = recordingsDirManager.dir;

async function ensureRecordingsDir() {
	try {
		await recordingsDirManager.ensureExists();
		console.log("RECORDINGS_DIR:", RECORDINGS_DIR);
		console.log("User Data Path:", app.getPath("userData"));
	} catch (error) {
		console.error("Failed to create recordings directory:", error);
	}
}

/**
 * Switches where new recordings are written. `null` resets to the default
 * (userData/recordings). Existing files stay where they are. Refused while a
 * recording is active; see RecordingsDirManager.setDir.
 */
export async function setRecordingsDir(customDir: string | null): Promise<string> {
	RECORDINGS_DIR = await recordingsDirManager.setDir(customDir);
	return RECORDINGS_DIR;
}

export function getRecordingsDirInfo() {
	return recordingsDirManager.getInfo();
}

// The built directory structure
//
// ├─┬─┬ dist
// │ │ └── index.html
// │ │
// │ ├─┬ dist-electron
// │ │ ├── main.js
// │ │ └── preload.mjs
// │
process.env.APP_ROOT = path.join(__dirname, "..");

// Use ['ENV_NAME'] avoid vite:define plugin - Vite@2.x
export const VITE_DEV_SERVER_URL = process.env["VITE_DEV_SERVER_URL"];
export const MAIN_DIST = path.join(process.env.APP_ROOT, "dist-electron");
export const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");

process.env.VITE_PUBLIC = VITE_DEV_SERVER_URL
	? path.join(process.env.APP_ROOT, "public")
	: RENDERER_DIST;

// Window references
let mainWindow: BrowserWindow | null = null;
let sourceSelectorWindow: BrowserWindow | null = null;
let countdownOverlayWindow: BrowserWindow | null = null;
let notesWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let selectedSourceName = "";
const isMac = process.platform === "darwin";
const trayIconSize = isMac ? 16 : 24;

// Tray Icons
const defaultTrayIcon = getTrayIcon(isMac ? "trayTemplate.png" : "openscreen.png", trayIconSize);
if (isMac) defaultTrayIcon.setTemplateImage(true);
const recordingTrayIcon = getTrayIcon("rec-button.png", trayIconSize);

function createWindow() {
	if (isWindowsUpdatePending()) return;
	if (mainWindow && !mainWindow.isDestroyed()) {
		return;
	}

	mainWindow = createHudOverlayWindow();
}

function showMainWindow() {
	if (mainWindow && !mainWindow.isDestroyed()) {
		bringToFront(mainWindow);
		return;
	}

	createWindow();
}

if (cliCommand) {
	runCli(cliCommand);
} else if (hasSingleInstanceLock) {
	app.on("second-instance", () => {
		showMainWindow();
	});
} else {
	app.quit();
}

function isEditorWindow(window: BrowserWindow) {
	return window.webContents.getURL().includes("windowType=editor");
}

function sendEditorMenuAction(
	channel: "menu-load-project" | "menu-save-project" | "menu-save-project-as" | "menu-new-project",
) {
	let targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;

	if (!targetWindow || targetWindow.isDestroyed() || !isEditorWindow(targetWindow)) {
		createEditorWindowWrapper();
		targetWindow = mainWindow;
		if (!targetWindow || targetWindow.isDestroyed()) return;

		targetWindow.webContents.once("did-finish-load", () => {
			if (!targetWindow || targetWindow.isDestroyed()) return;
			targetWindow.webContents.send(channel);
		});
		return;
	}

	targetWindow.webContents.send(channel);
}

/**
 * Resolve which window the Edit menu's Undo/Redo is aimed at. The routing itself
 * is `routeEditorUndoRedo`, in `edit-menu.ts`, where a test can reach it.
 */
function sendEditorUndoRedo(channel: EditorUndoRedoChannel) {
	const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
	routeEditorUndoRedo(channel, targetWindow, () => !!targetWindow && isEditorWindow(targetWindow));
}

function setupApplicationMenu() {
	const isMac = process.platform === "darwin";
	const template: Electron.MenuItemConstructorOptions[] = [];

	if (isMac) {
		template.push({
			label: app.name,
			submenu: [
				{
					role: "about",
					label: mainT("common", "actions.about") || "About OpenScreen",
				},
				{
					label: mainT("common", "actions.permissions") || "Permissions…",
					click: showPermissionsWindow,
				},
				{ type: "separator" as const },
				{
					label: mainT("common", "actions.saveDiagnostics") || "Save Diagnostics",
					click: runSaveDiagnostics,
				},
				// Permanent and unconditional, unlike the update check this app no longer has: a link
				// to the repo is the one thing every channel may show. Not in the tray, which is the
				// recording surface — nothing asks for a favour mid-take.
				{
					label: mainT("common", "actions.starOnGithub") || "Star on GitHub",
					click: runStarOnGithub,
				},
				{ type: "separator" },
				{
					role: "services",
					label: mainT("common", "actions.services") || "Services",
				},
				{ type: "separator" },
				{
					role: "hide",
					label: mainT("common", "actions.hide") || "Hide OpenScreen",
				},
				{
					role: "hideOthers",
					label: mainT("common", "actions.hideOthers") || "Hide Others",
				},
				{
					role: "unhide",
					label: mainT("common", "actions.unhide") || "Show All",
				},
				{ type: "separator" },
				{ role: "quit", label: mainT("common", "actions.quit") || "Quit" },
			],
		});
	}

	template.push(
		{
			label: mainT("common", "actions.file") || "File",
			submenu: [
				{
					label: mainT("dialogs", "unsavedChanges.newProject") || "New Project",
					accelerator: "CmdOrCtrl+N",
					click: () => sendEditorMenuAction("menu-new-project"),
				},
				{ type: "separator" as const },
				{
					label: mainT("dialogs", "unsavedChanges.loadProject") || "Load Project…",
					accelerator: "CmdOrCtrl+O",
					click: () => sendEditorMenuAction("menu-load-project"),
				},
				{
					label: mainT("dialogs", "unsavedChanges.saveProject") || "Save Project…",
					accelerator: "CmdOrCtrl+S",
					click: () => sendEditorMenuAction("menu-save-project"),
				},
				{
					label: mainT("dialogs", "unsavedChanges.saveProjectAs") || "Save Project As…",
					accelerator: "CmdOrCtrl+Shift+S",
					click: () => sendEditorMenuAction("menu-save-project-as"),
				},
				...(isMac
					? []
					: [
							{ type: "separator" as const },
							{
								role: "quit" as const,
								label: mainT("common", "actions.quit") || "Quit",
							},
						]),
			],
		},
		{
			label: mainT("common", "actions.edit") || "Edit",
			// Built in `edit-menu.ts` — read its header for why Undo/Redo are not roles.
			submenu: buildEditMenuSubmenu({
				label: (key, fallback) => mainT("common", key) || fallback,
				dispatch: sendEditorUndoRedo,
			}),
		},
		{
			label: mainT("common", "actions.view") || "View",
			submenu: [
				{
					role: "reload",
					label: mainT("common", "actions.reload") || "Reload",
				},
				{
					role: "forceReload",
					label: mainT("common", "actions.forceReload") || "Force Reload",
				},
				{
					role: "toggleDevTools",
					label: mainT("common", "actions.toggleDevTools") || "Toggle Developer Tools",
				},
				{ type: "separator" },
				{
					role: "resetZoom",
					label: mainT("common", "actions.actualSize") || "Actual Size",
				},
				{
					role: "zoomIn",
					label: mainT("common", "actions.zoomIn") || "Zoom In",
				},
				{
					role: "zoomOut",
					label: mainT("common", "actions.zoomOut") || "Zoom Out",
				},
				{ type: "separator" },
				{
					role: "togglefullscreen",
					label: mainT("common", "actions.toggleFullScreen") || "Toggle Full Screen",
				},
			],
		},
		{
			label: mainT("common", "actions.window") || "Window",
			submenu: isMac
				? [
						{
							role: "minimize",
							label: mainT("common", "actions.minimize") || "Minimize",
						},
						{ role: "zoom" },
						{ type: "separator" },
						{ role: "front" },
					]
				: [
						{
							role: "minimize",
							label: mainT("common", "actions.minimize") || "Minimize",
						},
						{
							role: "close",
							label: mainT("common", "actions.close") || "Close",
						},
					],
		},
	);

	// Windows and Linux have no app menu, so About lives under Help, which is where those
	// platforms look for it.
	if (!isMac) {
		template.push({
			label: mainT("common", "actions.help") || "Help",
			submenu: [
				{
					label: mainT("common", "actions.about") || "About OpenScreen",
					click: runAboutDialog,
				},
				{ type: "separator" as const },
				{
					label: mainT("common", "actions.saveDiagnostics") || "Save Diagnostics",
					click: runSaveDiagnostics,
				},
				{
					label: mainT("common", "actions.starOnGithub") || "Star on GitHub",
					click: runStarOnGithub,
				},
			],
		});
	}

	const menu = Menu.buildFromTemplate(template);
	Menu.setApplicationMenu(menu);
}

function createTray() {
	tray = new Tray(defaultTrayIcon);
	tray.on("click", () => {
		showMainWindow();
	});
	tray.on("double-click", () => {
		showMainWindow();
	});
}

function getTrayIcon(filename: string, size: number) {
	return nativeImage
		.createFromPath(path.join(process.env.VITE_PUBLIC || RENDERER_DIST, filename))
		.resize({
			width: size,
			height: size,
			quality: "best",
		});
}

/** Message boxes must be owned by a window. The HUD is `alwaysOnTop` and `skipTaskbar`
 *  (electron/windows.ts), so an unowned dialog opens *behind* it on Windows and most Linux
 *  WMs, with no taskbar entry to recover it — the user sees a button flash and nothing else.
 *  Mirrors what ipc/handlers.ts already does for its own dialogs. On macOS the HUD is
 *  skipped as an owner (see messageBox.ts). */
function showMessageBox(options: Electron.MessageBoxOptions) {
	const visible = (win: BrowserWindow | null) =>
		win && !win.isDestroyed() && win.isVisible() ? win : null;
	// A modal owned by a hidden window may never be drawn, so an unowned dialog is the safer
	// fallback when the HUD has been closed to the tray.
	const parent = visible(BrowserWindow.getFocusedWindow()) ?? visible(mainWindow);
	return showMessageBoxOver(parent, options);
}

function aboutFacts(): AboutFacts {
	return {
		version: app.getVersion(),
		channel: getInstallChannel(),
		platform: process.platform,
		arch: process.arch,
		electron: process.versions.electron,
		chrome: process.versions.chrome,
		node: process.versions.node,
	};
}

/** macOS gets its native About panel (the app menu's `role: "about"` opens it) because that
 *  is the window its users expect; this is the only chance to put our facts in it. Nothing
 *  here is translated, so it needs no re-run when the locale changes. */
function configureAboutPanel() {
	if (!usesNativeAboutPanel(process.platform)) return;
	const facts = aboutFacts();
	app.setAboutPanelOptions({
		applicationName: PRODUCT_NAME,
		applicationVersion: facts.version,
		// Rendered in parentheses after the version, where a build number would go. The install
		// channel is worth more there than a second copy of the version.
		version: facts.channel,
		copyright: COPYRIGHT,
		credits: formatAboutDetail(facts),
	});
}

/** Mirrors `updateCheckInFlight`. A menu item cannot fire twice — the menu closes on the
 *  click — but the in-app menu reaches the same box from a renderer, where a double click or
 *  a held Enter can, and every one of those would stack another modal on the same parent. */
let aboutDialogOpen = false;

/** The About box for the platforms with no native panel worth opening. The "Copy" button is
 *  the point of building it ourselves: version, runtime and install channel are exactly what
 *  a bug report needs, and retyping them off a screenshot is how they arrive wrong. */
async function showAboutDialog() {
	if (aboutDialogOpen) return;
	aboutDialogOpen = true;
	try {
		await presentAboutDialog();
	} finally {
		aboutDialogOpen = false;
	}
}

async function presentAboutDialog() {
	const facts = aboutFacts();
	const detail = `${formatAboutDetail(facts)}\n${COPYRIGHT}`;
	const heading = `${PRODUCT_NAME} ${facts.version}`;
	const choice = await showMessageBox({
		type: "info",
		title: mainT("common", "actions.about") || "About OpenScreen",
		message: heading,
		detail,
		buttons: [
			mainT("common", "actions.close") || "Close",
			mainT("common", "actions.copy") || "Copy",
		],
		defaultId: 0,
		cancelId: 0,
		noLink: true,
	});
	if (choice.response === 1) clipboard.writeText(`${heading}\n${detail}`);
}

/** Menu entry point. Not `void showAboutDialog()`: an unhandled rejection here is re-thrown
 *  by main-process-errors and would take the main process with it. */
function runAboutDialog() {
	showAboutDialog().catch((error) => {
		console.error("[about] dialog failed", error);
	});
}

/** Menu, tray and renderer all end up here, so the link cannot drift between them. */
function runStarOnGithub() {
	shell.openExternal(REPO_URL).catch((error) => {
		console.error("[star] could not open the repo page", error);
	});
}

/**
 * Menu and tray entry point for exporting a diagnostic bundle. The backend
 * (`exportDiagnosticFile`) and its "Save Diagnostics" label already existed —
 * nothing in the app ever called it (getopenscreen/openscreen#460). Reveals
 * the written file on success, the same confirmation the export flow's "Show
 * in folder" gives, so there is no need for a second dialog on top of the
 * native Save dialog the user already went through.
 *
 * No renderer `projectState`/`logs` to attach from here, unlike the in-app
 * crash path this shares a payload shape with — the diagnostic value for a
 * capture bug is almost entirely `helperOutput`/`mainProcessLogs`, which
 * `exportDiagnosticFile` reads straight from the main process regardless. The
 * open project is left out on purpose: a bundle may be attached to a public
 * issue, and a project carries its transcripts.
 */
function runSaveDiagnostics() {
	exportDiagnosticFile({ error: "Manual diagnostic export", projectState: null, logs: [] })
		.then((result) => {
			if (result.canceled) return;
			if (!result.success) {
				// exportDiagnosticFile resolves rather than rejects on a write
				// failure, so this is the branch that turns "user picked a save
				// location and got silence" into a visible error instead of a
				// menu action that looks like it did nothing.
				showMessageBox({
					type: "error",
					title: PRODUCT_NAME,
					message: mainT("dialogs", "export.failed") || "Export Failed",
					detail: result.error,
				}).catch((error) => {
					console.error("[diagnostics] failure dialog failed", error);
				});
				return;
			}
			if (result.path) {
				shell.showItemInFolder(result.path);
			}
		})
		.catch((error) => {
			console.error("[diagnostics] save failed", error);
		});
}

/** Mirrors the flag that drives the tray icon, and gates the few actions that must not run mid-take. */
let isRecording = false;

function updateTrayMenu(recording: boolean = false) {
	if (!tray) return;
	const trayIcon = recording ? recordingTrayIcon : defaultTrayIcon;
	const trayToolTip = recording
		? mainT("common", "actions.recordingStatus", {
				source: selectedSourceName,
			}) || `Recording: ${selectedSourceName}`
		: PRODUCT_NAME;
	const menuTemplate = recording
		? [
				{
					label: mainT("common", "actions.stopRecording") || "Stop Recording",
					click: () => {
						if (mainWindow && !mainWindow.isDestroyed()) {
							mainWindow.webContents.send("stop-recording-from-tray");
						}
					},
				},
			]
		: [
				{
					label: mainT("common", "actions.open") || "Open",
					click: () => {
						showMainWindow();
					},
				},
				// The About box's other homes are menu-bar items, and no window this app creates
				// shows a menu bar: the HUD is frameless (electron/windows.ts), and the editor and
				// notes windows call setAutoHideMenuBar(true) on Windows and Linux. Without this
				// entry the box — and the Copy button that is the point of building it ourselves —
				// is reachable there only by opening the editor and holding Alt.
				isMac
					? {
							role: "about" as const,
							label: mainT("common", "actions.about") || "About OpenScreen",
						}
					: {
							label: mainT("common", "actions.about") || "About OpenScreen",
							click: runAboutDialog,
						},
				// Right next to About, and reachable without opening any window: this is the
				// one place in the app most likely to still be usable right after a recording
				// failed to stop, which is exactly when the [stop-timing]/encoder-selection
				// lines this exports are worth the most (getopenscreen/openscreen#460).
				{
					label: mainT("common", "actions.saveDiagnostics") || "Save Diagnostics",
					click: runSaveDiagnostics,
				},
				...(isMac
					? [
							{
								label: mainT("common", "actions.permissions") || "Permissions…",
								click: showPermissionsWindow,
							},
						]
					: []),
				{ type: "separator" as const },
				{
					label: mainT("common", "actions.quit") || "Quit",
					click: () => {
						app.quit();
					},
				},
			];
	tray.setImage(trayIcon);
	tray.setToolTip(trayToolTip);
	tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
}

let editorHasUnsavedChanges = false;
let isForceClosing = false;
let isCloseConfirmInFlight = false;

ipcMain.on("set-has-unsaved-changes", (_, hasChanges: boolean) => {
	editorHasUnsavedChanges = hasChanges;
});

// Quit requested from the editor's in-app File menu. Mirrors the native
// menu's role:"quit" so the unsaved-changes close flow still runs.
ipcMain.on("app-quit", () => {
	app.quit();
});

function forceCloseEditorWindow(windowToClose: BrowserWindow | null) {
	if (!windowToClose || windowToClose.isDestroyed()) return;

	isForceClosing = true;
	setImmediate(() => {
		try {
			if (!windowToClose.isDestroyed()) {
				windowToClose.close();
			}
		} finally {
			isForceClosing = false;
		}
	});
}

function createEditorWindowWrapper() {
	if (mainWindow) {
		isForceClosing = true;
		mainWindow.close();
		isForceClosing = false;
		mainWindow = null;
	}
	mainWindow = createEditorWindow();
	editorHasUnsavedChanges = false;

	mainWindow.on("close", (event) => {
		if (isForceClosing || !editorHasUnsavedChanges || isCloseConfirmInFlight) return;

		event.preventDefault();
		isCloseConfirmInFlight = true;

		const windowToClose = mainWindow;
		if (!windowToClose || windowToClose.isDestroyed()) return;

		// Ask renderer to show the in-app close dialog.
		windowToClose.webContents.send("request-close-confirm");

		ipcMain.once("close-confirm-response", (event, choice: "save" | "discard" | "cancel") => {
			if (event.sender.id !== windowToClose?.webContents.id) return;
			isCloseConfirmInFlight = false;
			if (!windowToClose || windowToClose.isDestroyed()) return;

			if (choice === "save") {
				// Save first, then close when the renderer reports done.
				windowToClose.webContents.send("request-save-before-close");
				ipcMain.once("save-before-close-done", (event, shouldClose: boolean) => {
					if (event.sender.id !== windowToClose?.webContents.id) return;
					if (!shouldClose) return;
					forceCloseEditorWindow(windowToClose);
				});
			} else if (choice === "discard") {
				forceCloseEditorWindow(windowToClose);
			}
			// "cancel": flag reset, window stays open
		});
	});
}

function createSourceSelectorWindowWrapper() {
	sourceSelectorWindow = createSourceSelectorWindow();
	sourceSelectorWindow.on("closed", () => {
		sourceSelectorWindow = null;
		if (mainWindow && !mainWindow.isDestroyed()) {
			mainWindow.webContents.send("source-selector-closed");
		}
	});
	return sourceSelectorWindow;
}

function createNotesWindowWrapper() {
	{
		notesWindow = createNotesWindow();
		notesWindow.on("closed", () => {
			notesWindow = null;
			if (mainWindow && !mainWindow.isDestroyed()) {
				mainWindow.webContents.send("notes-window-closed");
			}
		});
		return notesWindow;
	}
}

function createCountdownOverlayWindowWrapper() {
	if (countdownOverlayWindow && !countdownOverlayWindow.isDestroyed()) {
		return countdownOverlayWindow;
	}

	countdownOverlayWindow = createCountdownOverlayWindow();
	countdownOverlayWindow.on("closed", () => {
		countdownOverlayWindow = null;
	});
	return countdownOverlayWindow;
}

// Closing every window quits the app (tray goes too). The in-app "Return to Recorder"
// button covers the editor-to-HUD round-trip, so closing the last window means "I'm done".
// CLI mode owns its own lifecycle (see electron/cli/cliMain.ts).
if (!cliCommand) {
	app.on("window-all-closed", () => {
		// Only when it is what starts the quit: a quit already under way closes every window too.
		if (!sttShutdownPromise) {
			console.info("[app] the last window closed; quitting");
		}
		app.quit();
	});
	// Printed because nothing else is: a renderer or GPU process that dies takes no window
	// with it, and the HUD, being transparent, just vanishes (#1021).
	app.on("render-process-gone", (_event, webContents, details) => {
		console.error(describeRenderProcessGone(webContents.getURL(), details));
	});
	app.on("child-process-gone", (_event, details) => {
		console.error(describeChildProcessGone(details));
	});
	// The countdown overlay hides between takes instead of closing, so it would keep
	// `window-all-closed` from ever firing (#961). Close it with the last other window. Every
	// HUD/editor switch opens the next window before the previous one's `closed` arrives, so
	// this only fires when the user really closed the last one.
	app.on("browser-window-created", (_, win) => {
		win.once("closed", () => {
			const preview = getCameraPreviewWindow();
			if (
				isOnlyLingeringOverlay(BrowserWindow.getAllWindows(), [countdownOverlayWindow, preview])
			) {
				countdownOverlayWindow?.close();
				// destroy(), not close(): the preview turns a close into a hide.
				preview?.destroy();
			}
		});
	});
}

app.on("activate", () => {
	if (cliCommand) return;
	// On macOS, re-open a window when the dock icon is clicked and none are open.
	const hasVisibleWindow = BrowserWindow.getAllWindows().some((window) => {
		if (window.isDestroyed() || !window.isVisible()) {
			return false;
		}

		const url = window.webContents.getURL();
		const isCountdownOverlayWindow = url.includes("windowType=countdown-overlay");
		return !isCountdownOverlayWindow;
	});
	if (!hasVisibleWindow) {
		showMainWindow();
	}
});

let sttShutdownPromise: Promise<void> | null = null;
let sttShutdownFinished = false;

// Electron does not wait for an async event listener. Hold the first quit long
// enough to terminate the long-lived Whisper helper, then re-enter app.quit()
// with a guard so the second before-quit event can proceed normally. Without
// this, a normal Cmd+Q orphaned the helper under launchd with the model and GPU
// resources still resident after every OpenScreen window had gone away.
app.on("before-quit", (event) => {
	if (sttShutdownFinished) return;
	event.preventDefault();
	if (sttShutdownPromise) return;
	// The one line that tells a quit from a crash in a pasted Terminal log. CLI runs report
	// their own end on their own protocol.
	if (!cliCommand) {
		console.info("[app] quitting");
	}
	sttShutdownPromise = shutdownStt()
		.catch((error) => {
			console.error("[stt] Failed to stop whisper helper during app quit:", error);
		})
		// Chat history is written asynchronously. Flushing after the helper stops also
		// catches a reply that landed meanwhile; a turn still running is not waited for.
		.then(flushChatPersistence)
		.finally(() => {
			sttShutdownFinished = true;
			app.quit();
		});
});

app.on("will-quit", () => {
	unregisterAllGlobalShortcuts();
	mainLogFile.flush();
});

const appReady = !cliCommand && hasSingleInstanceLock ? app.whenReady() : null;

appReady?.then(async () => {
	// Force "regular" activation policy so the Dock icon appears. The HUD overlay
	// (transparent, frameless, skipTaskbar) is the first window, and AppKit would
	// otherwise classify us as an accessory app.
	if (process.platform === "darwin") {
		app.dock?.show();
	}

	session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
		const allowed = [
			"media",
			"audioCapture",
			"microphone",
			"videoCapture",
			"camera",
			"screen",
			"display-capture",
		];
		return allowed.includes(permission);
	});

	session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
		const allowed = [
			"media",
			"audioCapture",
			"microphone",
			"videoCapture",
			"camera",
			"screen",
			"display-capture",
		];
		callback(allowed.includes(permission));
	});

	session.defaultSession.setDisplayMediaRequestHandler(
		(request, callback) => {
			const source = getSelectedDesktopSource();
			// ponytail: diagnostic for the 0-byte screen-recording bug. Log what
			// we're handing to the renderer so we can see if the source is stale
			// or the handler is returning an empty payload.
			console.info(
				`[display-media] videoRequested=${request.videoRequested} ` +
					`audioRequested=${request.audioRequested} ` +
					`source=${source ? `${source.id} (${source.name})` : "(none)"}`,
			);
			if (!request.videoRequested || !source) {
				callback({});
				return;
			}

			callback({
				video: source,
				...(request.audioRequested && process.platform === "win32" ? { audio: "loopback" } : {}),
			});
		},
		{ useSystemPicker: false },
	);

	// ponytail: forward renderer console.warn/error to main-process stdout so
	// recorder diagnostics (which fire in the renderer) show up next to the
	// main-process logs in `npm run dev` output. Without this, the
	// `[recorder:...]` lines from recorderHandle.ts are only visible in
	// DevTools. One-time wire; no per-message cost beyond a single IPC hop.
	const logChannels = ["log", "warn", "error"] as const;
	for (const channel of logChannels) {
		ipcMain.on(`renderer-console-${channel}`, (_event, ...args) => {
			const text = args
				.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
				.join(" ");
			const stream = channel === "error" ? process.stderr : process.stdout;
			stream.write(`[renderer:${channel}] ${text}\n`);
		});
	}

	// No permission is requested at launch. Screen Recording, Accessibility, the microphone
	// and the camera are all gathered in the permissions window (electron/permissions),
	// opened below when recording cannot work yet; the microphone and camera are also
	// requested at the moment a take first uses them.
	registerPermissionsIpc();

	ipcMain.on("hud-overlay-close", () => {
		app.quit();
	});
	ipcMain.handle("set-locale", (_, locale: string) => {
		setMainLocale(locale);
		setupApplicationMenu();
		updateTrayMenu();
	});

	ipcMain.handle("update-global-shortcut", (_, binding: ShortcutBinding) => {
		const success = registerOpenAppShortcut(binding, showMainWindow);
		return { success };
	});

	ipcMain.handle("is-global-shortcut-available", () => isGlobalShortcutAvailable());

	// The HUD's settings panel shows the running version.
	ipcMain.handle("get-app-info", () => ({
		version: app.getVersion(),
	}));

	// The one-time star ask. Decided here, not in the renderer, for the same reason the update
	// check is: the take flag and the install channel live in this file, and a rule enforced in
	// two places is a rule that gets asked two different ways. The renderer learns yes or no —
	// never the counters behind it, which stay on disk and are reported nowhere.
	//
	// Its own store instance: `AppSettingsStore` is a stateless wrapper around one JSON file, so
	// this costs a path string, and the alternative is threading ipc/handlers.ts' instance out
	// through a module that has no other reason to export it.
	const starPromptSettings = new AppSettingsStore(app.getPath("userData"));

	ipcMain.handle("star-prompt:export-finished", () => {
		const { successfulExports, dismissed } = starPromptSettings.recordSuccessfulExport();
		return {
			offer: offersStarPrompt({
				successfulExports,
				dismissed,
				recording: isRecording,
				// Every handler in this file is registered inside `appReady`, which the CLI boot
				// path never reaches, so this is the second lock on a shut door — see the note on
				// `headless` in star-prompt.ts.
				headless: cliCommand !== null,
			}),
			// Drives which links the prompt shows. A Store copy must not be pointed at Releases
			// or at an .exe, so it is offered the repo root and the Store's own review page.
			store: getInstallChannel() === "store",
		};
	});

	// Opening the repo goes through main like the Store link does, so the renderer holds no URL
	// at all and every surface that offers a star opens the same one.
	ipcMain.handle("star-prompt:open-repo", () => {
		runStarOnGithub();
	});

	// Starring and declining are the same answer to this handler: the ask is over either way.
	ipcMain.handle("star-prompt:dismiss", () => {
		starPromptSettings.dismissStarPrompt();
	});

	// The deep link is built in the main process and never crosses the IPC boundary as a string.
	// `open-external-url` allows http/https/mailto only — deliberately, because handing the OS a
	// custom scheme from a renderer that runs with `webSecurity:false` is a launch primitive —
	// and one fixed URL is not a reason to widen that.
	ipcMain.handle("star-prompt:open-store-review", async () => {
		if (getInstallChannel() !== "store") return { success: false };
		await shell.openExternal(storeReviewUrl());
		return { success: true };
	});

	// The editor's app menu opens the SAME About box the native menu and the tray do, rather
	// than rendering its own panel: the version block exists to be pasted into a bug report,
	// and a second React spelling of it is a second thing to keep in step with about.ts.
	//
	// Returns immediately instead of awaiting the box: awaiting it would leave the renderer's
	// promise pending for as long as the user leaves the dialog open.
	ipcMain.handle("show-about", () => {
		// macOS asked for its own panel and `configureAboutPanel()` already filled it in.
		// Calling runAboutDialog() here would open a second, differently-shaped box beside the
		// one the app menu's `role: "about"` gives — the exact duplication about.ts:31-33 warns
		// against.
		if (usesNativeAboutPanel(process.platform)) {
			app.showAboutPanel();
			return;
		}
		runAboutDialog();
	});

	// The editor's wordmark menu: the same Save Diagnostics as the tray and the app menu, which
	// the editor has no bar for on Windows and Linux. Not awaited, like About above.
	ipcMain.handle("save-diagnostics", () => {
		runSaveDiagnostics();
	});

	createTray();
	updateTrayMenu();
	configureAboutPanel();
	setupApplicationMenu();
	await ensureRecordingsDir();

	function switchToHudWrapper() {
		if (isWindowsUpdatePending()) return;
		if (mainWindow) {
			isForceClosing = true;
			mainWindow.close();
			isForceClosing = false;
			mainWindow = null;
		}
		showMainWindow();
	}

	const { mcpController, mcpAppChannel } = registerIpcHandlers(
		createEditorWindowWrapper,
		createSourceSelectorWindowWrapper,
		createCountdownOverlayWindowWrapper,
		createNotesWindowWrapper,
		() => mainWindow,
		() => sourceSelectorWindow,
		() => notesWindow,
		() => countdownOverlayWindow,
		(recording: boolean, sourceName: string, preparing = false) => {
			selectedSourceName = sourceName;
			isRecording = recording && !preparing;
			setDisplaySleepBlocked(recording);
			if (!tray) createTray();
			updateTrayMenu(isRecording);
			setupApplicationMenu();
			if (!recording) {
				showMainWindow();
			}
		},
		switchToHudWrapper,
		() => editorHasUnsavedChanges,
	);

	// Native STT (whisper.cpp + forced alignment) — single instance per app.
	registerSttIpc(ipcMain);

	await loadAndRegisterGlobalShortcut(showMainWindow);

	// --bench=<query>: run the export bench instead of the app. Opens the real
	// editor window (same webPreferences, same preload) pointed at the bench
	// entry, and quits when it reports back. See src/bench/runBench.ts.
	const benchArg = process.argv.find((a) => a.startsWith("--bench="));
	if (benchArg) {
		ipcMain.handle("bench:finished", () => {
			// Let the reply reach the renderer before the process goes away.
			setTimeout(() => app.exit(0), 100);
		});
		const query = Object.fromEntries(new URLSearchParams(benchArg.slice("--bench=".length)));
		mainWindow = createEditorWindow({ ...query, windowType: "bench" });
		return;
	}

	createWindow();
	// Off unless the user turned it on in Settings → AI. Started here rather than
	// in registerIpcHandlers so neither the headless CLI nor a bench run binds it.
	void mcpController.startIfEnabled();
	// Always on, unlike the in-app server: `openscreen mcp` forwards its document calls here
	// so the app stays the one writer of its projects (app-channel.ts). Without it, that
	// server works on the files and refuses the project the editor holds.
	serveAppChannel({ userDataDir: app.getPath("userData"), ...mcpAppChannel })
		.then((channel) => app.once("will-quit", () => channel.close()))
		.catch((error) => console.warn("[mcp] could not open the channel for openscreen mcp:", error));
	void showPermissionsWindowIfNeeded().catch((error) =>
		console.warn("[permissions] could not read the permissions at launch:", error),
	);
});

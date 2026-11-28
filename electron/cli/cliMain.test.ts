// `openscreen mcp` boots the stdio server and, when its client closes the pipe, takes the
// Whisper helper down before the process exits. runCli runs for real here; only Electron and
// the heavy services around the MCP server are stubbed.

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runCli } from "./cliMain";

const mocks = vi.hoisted(() => ({
	userData: "",
	serve: vi.fn(async (_options: { onClose: () => void }) => ({ isBusy: () => false })),
	shutdownStt: vi.fn(async () => undefined),
}));

vi.mock("electron", () => ({
	app: {
		getPath: () => mocks.userData,
		getVersion: () => "2.1.0",
		exit: vi.fn(),
		on: vi.fn(),
		whenReady: () => Promise.resolve(),
		commandLine: { appendSwitch: vi.fn() },
	},
	BrowserWindow: class {},
	ipcMain: { handle: vi.fn() },
	Menu: { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn() },
	net: { fetch: vi.fn() },
	session: {
		defaultSession: {
			setPermissionCheckHandler: vi.fn(),
			setPermissionRequestHandler: vi.fn(),
			setDisplayMediaRequestHandler: vi.fn(),
		},
	},
	systemPreferences: {},
}));
vi.mock("../ipc/handlers", () => ({
	getSelectedDesktopSource: () => null,
	registerIpcHandlers: () => ({ agentServices: {} }),
}));
vi.mock("../mcp/hidden-video", () => ({ openVideoInHiddenWindow: vi.fn() }));
vi.mock("../mcp/stdio-server", () => ({ serveMcpOverStdio: mocks.serve }));
vi.mock("../stt", () => ({ registerSttIpc: vi.fn(), shutdownStt: mocks.shutdownStt }));
vi.mock("../windows", () => ({ createRunnerWindow: vi.fn() }));
vi.mock("./runnerHost", () => ({ createRunnerHost: () => ({}) }));
vi.mock("./sessionData", () => ({ isolateCliSessionData: vi.fn() }));

beforeEach(() => {
	mocks.userData = mkdtempSync(path.join(os.tmpdir(), "cli-mcp-"));
	mocks.serve.mockClear();
	mocks.shutdownStt.mockClear();
	vi.mocked(app.exit).mockClear();
	// The darwin branch touches the dock and menu, which this test is not about.
	vi.spyOn(process, "platform", "get").mockReturnValue("linux");
	// runCli's fatal-error handlers would outlive the test and exit the worker.
	vi.spyOn(process, "on").mockReturnValue(process);
});

afterEach(() => {
	vi.restoreAllMocks();
	rmSync(mocks.userData, { recursive: true, force: true });
});

it("serves MCP over stdio, then closes the helper before exiting", async () => {
	runCli({ kind: "mcp" });
	await vi.waitFor(() => expect(mocks.serve).toHaveBeenCalledOnce());

	mocks.serve.mock.calls[0][0].onClose();
	await Promise.resolve();

	expect(mocks.shutdownStt).toHaveBeenCalledOnce();
	expect(app.exit).toHaveBeenCalledWith(0);
});

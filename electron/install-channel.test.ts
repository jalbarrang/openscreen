import { describe, expect, it } from "vitest";
import { classifyInstall, type InstallProbe } from "./install-channel";

/** A packaged Linux install with no channel markers at all. Every case overrides only the
 *  fields it is about, so a test never accidentally depends on the host it runs on. */
function probe(overrides: Partial<InstallProbe> = {}): InstallProbe {
	return {
		platform: "linux",
		isPackaged: true,
		execPath: "/opt/Openscreen/openscreen",
		windowsStore: false,
		env: {},
		hasFlatpakInfo: false,
		packageType: null,
		...overrides,
	};
}

describe("classifyInstall", () => {
	it("reports dev for an unpacked build regardless of platform", () => {
		for (const platform of ["win32", "darwin", "linux"] as const) {
			expect(classifyInstall(probe({ platform, isPackaged: false }))).toBe("dev");
		}
	});

	it("classifies the installers we build and own", () => {
		expect(classifyInstall(probe({ platform: "win32" }))).toBe("nsis");
		expect(classifyInstall(probe({ platform: "darwin" }))).toBe("dmg");
		expect(classifyInstall(probe({ env: { APPIMAGE: "/home/u/Apps/Openscreen.AppImage" } }))).toBe(
			"appimage",
		);
		for (const packageType of ["deb", "rpm", "pacman"] as const) {
			expect(classifyInstall(probe({ packageType }))).toBe(packageType);
		}
	});

	it("classifies the channels a package manager owns", () => {
		expect(classifyInstall(probe({ platform: "win32", windowsStore: true }))).toBe("store");
		expect(classifyInstall(probe({ env: { FLATPAK_ID: "com.getopenscreen.OpenScreen" } }))).toBe(
			"flatpak",
		);
		expect(classifyInstall(probe({ hasFlatpakInfo: true }))).toBe("flatpak");
		expect(
			classifyInstall(probe({ env: { SNAP: "/snap/openscreen/42", SNAP_REVISION: "42" } })),
		).toBe("snap");
		expect(classifyInstall(probe({ execPath: "/nix/store/abc-openscreen/bin/openscreen" }))).toBe(
			"nix",
		);
	});

	// The ordering cases. Each of these markers coexists with a self-owned one, and getting the
	// order wrong is what produces a second parallel installation.
	it("prefers the platform owner when both kinds of marker are present", () => {
		expect(classifyInstall(probe({ env: { FLATPAK_ID: "x" }, packageType: "deb" }))).toBe(
			"flatpak",
		);
		expect(
			classifyInstall(probe({ env: { SNAP: "/snap/x", SNAP_REVISION: "1" }, packageType: "deb" })),
		).toBe("snap");
		expect(
			classifyInstall(
				probe({ execPath: "/nix/store/x/bin/openscreen", env: { APPIMAGE: "/x.AppImage" } }),
			),
		).toBe("nix");
		// The Microsoft Store build is still a win32 packaged app; without the check it is "nsis".
		expect(classifyInstall(probe({ platform: "win32", windowsStore: true }))).toBe("store");
	});

	it("does not mistake a stray SNAP variable for a snap install", () => {
		expect(classifyInstall(probe({ env: { SNAP: "/snap/something" } }))).toBe("unknown");
	});

	it("returns unknown rather than guessing when a Linux build carries no marker", () => {
		// package-type is only written when a publish config resolves. Guessing "appimage" here
		// would hand a .deb to the AppImage updater, which fails on the missing APPIMAGE var.
		expect(classifyInstall(probe())).toBe("unknown");
		expect(classifyInstall(probe({ packageType: "tar.gz" }))).toBe("unknown");
	});
});

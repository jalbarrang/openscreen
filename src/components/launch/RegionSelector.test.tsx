// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_SCREEN_REGION } from "../../../electron/screen-region";
import { RegionSelector } from "./RegionSelector";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: () => (key: string) => key,
}));

/** The display the main process put this overlay on, read from `?displayId=`. */
function mountOverlay(displayId: number) {
	window.history.replaceState(null, "", `/?windowType=region-selector&displayId=${displayId}`);
	return render(<RegionSelector />);
}

function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
	const root = screen.getByTestId("region-selector-root");
	fireEvent.pointerDown(root, { button: 0, clientX: from.x, clientY: from.y });
	act(() => {
		fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
	});
	act(() => {
		fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
	});
}

describe("RegionSelector", () => {
	let confirmScreenRegion: ReturnType<typeof vi.fn>;
	let cancelScreenRegion: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		confirmScreenRegion = vi.fn();
		cancelScreenRegion = vi.fn();
		window.electronAPI = {
			...window.electronAPI,
			confirmScreenRegion,
			cancelScreenRegion,
		} as typeof window.electronAPI;
	});

	it("reports the drag in window points, tagged with the display it belongs to", () => {
		mountOverlay(7);
		drag({ x: 100, y: 120 }, { x: 500, y: 420 });
		expect(confirmScreenRegion).toHaveBeenCalledWith({
			displayId: 7,
			x: 100,
			y: 120,
			width: 400,
			height: 300,
		});
	});

	it("normalises a drag that went up and to the left", () => {
		mountOverlay(7);
		drag({ x: 500, y: 420 }, { x: 100, y: 120 });
		expect(confirmScreenRegion).toHaveBeenCalledWith({
			displayId: 7,
			x: 100,
			y: 120,
			width: 400,
			height: 300,
		});
	});

	it("keeps a click that is too small to record, and stays open for the next try", () => {
		mountOverlay(7);
		drag({ x: 100, y: 100 }, { x: 100 + MIN_SCREEN_REGION - 1, y: 400 });
		expect(confirmScreenRegion).not.toHaveBeenCalled();
		expect(screen.queryByTestId("region-selector-selection")).toBeNull();
	});

	it("cancels the pick on Escape", () => {
		mountOverlay(7);
		fireEvent.keyDown(window, { key: "Escape" });
		expect(cancelScreenRegion).toHaveBeenCalledTimes(1);
	});
});

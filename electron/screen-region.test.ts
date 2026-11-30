import { describe, expect, it } from "vitest";
import {
	isScreenRegion,
	MIN_SCREEN_REGION,
	normalizeScreenRegion,
	sameScreenRegion,
	screenRegionLabel,
	toGlobalScreenRegion,
} from "./screen-region";

// The primary display of a 14" MacBook in its default scaled mode.
const display = { x: 0, y: 0, width: 1512, height: 949 };
// A second display placed to the LEFT, so its global origin is negative.
const secondDisplay = { x: -1728, y: 0, width: 1728, height: 1117 };

describe("normalizeScreenRegion", () => {
	it("keeps a drag inside the display as drawn", () => {
		expect(normalizeScreenRegion({ x: 100, y: 200, width: 400, height: 300 }, display)).toEqual({
			x: 100,
			y: 200,
			width: 400,
			height: 300,
		});
	});

	it("reorders a drag that went up and to the left", () => {
		expect(normalizeScreenRegion({ x: 500, y: 500, width: -400, height: -300 }, display)).toEqual({
			x: 100,
			y: 200,
			width: 400,
			height: 300,
		});
	});

	it("clips a drag that runs off the edge instead of asking for missing pixels", () => {
		expect(normalizeScreenRegion({ x: 1400, y: 800, width: 400, height: 300 }, display)).toEqual({
			x: 1400,
			y: 800,
			width: 112,
			height: 149,
		});
	});

	it("accepts a region on a display with a negative origin", () => {
		expect(
			normalizeScreenRegion({ x: -1600, y: 100, width: 400, height: 300 }, secondDisplay),
		).toEqual({ x: -1600, y: 100, width: 400, height: 300 });
	});

	it("clips against the negative display rather than the primary one", () => {
		// Global x -1800 is left of the secondary display's edge, so the region starts at it.
		expect(
			normalizeScreenRegion({ x: -1800, y: 0, width: 300, height: 200 }, secondDisplay),
		).toEqual({
			x: -1728,
			y: 0,
			width: 228,
			height: 200,
		});
	});

	it("refuses a click, and anything under the minimum side", () => {
		expect(normalizeScreenRegion({ x: 10, y: 10, width: 0, height: 0 }, display)).toBeNull();
		expect(
			normalizeScreenRegion({ x: 10, y: 10, width: MIN_SCREEN_REGION - 1, height: 400 }, display),
		).toBeNull();
	});

	it("refuses a drag that is entirely off the display", () => {
		expect(
			normalizeScreenRegion({ x: 5000, y: 5000, width: 200, height: 200 }, display),
		).toBeNull();
	});

	it("refuses what is not four numbers", () => {
		expect(normalizeScreenRegion(null, display)).toBeNull();
		expect(normalizeScreenRegion("100,100,400,300", display)).toBeNull();
		expect(
			normalizeScreenRegion({ x: 0, y: 0, width: Number.NaN, height: 300 }, display),
		).toBeNull();
	});
});

describe("isScreenRegion", () => {
	it("accepts a region and rejects a partial one", () => {
		expect(isScreenRegion({ x: 0, y: 0, width: 400, height: 300 })).toBe(true);
		expect(isScreenRegion({ x: 0, y: 0, width: 400 })).toBe(false);
		expect(isScreenRegion({ x: 0, y: 0, width: 0, height: 300 })).toBe(false);
		expect(isScreenRegion(null)).toBe(false);
	});
});

describe("sameScreenRegion", () => {
	it("separates two regions on the same display, and treats two absences as equal", () => {
		const a = { x: 0, y: 0, width: 400, height: 300 };
		expect(sameScreenRegion(a, { ...a })).toBe(true);
		expect(sameScreenRegion(a, { ...a, y: 1 })).toBe(false);
		expect(sameScreenRegion(null, undefined)).toBe(true);
		expect(sameScreenRegion(a, null)).toBe(false);
	});
});

describe("screenRegionLabel", () => {
	it("names the display and the size the take will have", () => {
		expect(screenRegionLabel("Screen 1", { x: 0, y: 0, width: 1280, height: 720 })).toBe(
			"Screen 1 · 1280×720",
		);
	});
});

describe("toGlobalScreenRegion", () => {
	it("turns a window-local drag into global points", () => {
		expect(
			toGlobalScreenRegion(
				{ x: 100, y: 200, width: 400, height: 300 },
				secondDisplay,
				secondDisplay,
			),
		).toEqual({ x: -1628, y: 200, width: 400, height: 300 });
	});

	it("follows the window when the window is not where the display starts", () => {
		// macOS clamps a window to the visible frame: 25pt of menu bar above a display-sized
		// overlay. The origin, not the display, is what the drag is measured from.
		const windowOrigin = { x: 0, y: 25 };
		expect(
			toGlobalScreenRegion({ x: 0, y: 0, width: 400, height: 300 }, windowOrigin, display),
		).toEqual({ x: 0, y: 25, width: 400, height: 300 });
	});

	it("clips against the display, and refuses a sliver", () => {
		expect(
			toGlobalScreenRegion({ x: 1400, y: 800, width: 400, height: 300 }, display, display),
		).toEqual({ x: 1400, y: 800, width: 112, height: 149 });
		expect(
			toGlobalScreenRegion({ x: 5000, y: 5000, width: 400, height: 300 }, display, display),
		).toBeNull();
	});
});

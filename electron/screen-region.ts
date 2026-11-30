/**
 * A part of one display, in points.
 *
 * The space is Electron's global display space — origin at the top-left corner of the primary
 * display, y growing down — because that is what `Display#bounds` is in, what a drag measured in
 * a window placed on that display converts to by adding the display origin, and what
 * ScreenCaptureKit's `SCStreamConfiguration.sourceRect` takes ("points in the display's logical
 * coordinate system", a space whose `SCContentFilter.contentRect` this codebase already maps
 * cursor events against).
 */
export type ScreenRegion = {
	x: number;
	y: number;
	width: number;
	height: number;
};

/** Smallest side a take can have, in points. Anything under this was a click, not a drag. */
export const MIN_SCREEN_REGION = 64;

const isNumber = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

/**
 * The region a drag describes, clipped to the display it was drawn on, or null when it is too
 * small to record.
 *
 * A drag up and to the left arrives with a negative width and height; that is a rectangle, not
 * an error, so the ends are put back in order first. Clipping is what keeps a drag that runs
 * off the edge of the display from asking ScreenCaptureKit for pixels that are not there —
 * ScreenCaptureKit answers that with a black band rather than an error.
 */
export function normalizeScreenRegion(
	raw: unknown,
	displayBounds: ScreenRegion,
	minSize: number = MIN_SCREEN_REGION,
): ScreenRegion | null {
	if (typeof raw !== "object" || raw === null) return null;
	const candidate = raw as Record<string, unknown>;
	const { width, height } = candidate;
	if (!isNumber(candidate.x) || !isNumber(candidate.y) || !isNumber(width) || !isNumber(height)) {
		return null;
	}
	if (width === 0 || height === 0) return null;

	const left = width < 0 ? candidate.x + width : candidate.x;
	const top = height < 0 ? candidate.y + height : candidate.y;
	const right = Math.max(left, left + Math.abs(width));
	const bottom = Math.max(top, top + Math.abs(height));

	// A display with a fractional size (a scaled Retina mode) must not gain a half point on
	// the right edge by floating-point addition, so the intersection is clamped, not trusted.
	const x = Math.round(Math.max(left, displayBounds.x));
	const y = Math.round(Math.max(top, displayBounds.y));
	const clampedRight = Math.round(Math.min(right, displayBounds.x + displayBounds.width));
	const clampedBottom = Math.round(Math.min(bottom, displayBounds.y + displayBounds.height));
	const clampedWidth = clampedRight - x;
	const clampedHeight = clampedBottom - y;

	if (clampedWidth < minSize || clampedHeight < minSize) return null;
	return { x, y, width: clampedWidth, height: clampedHeight };
}

/** Shape check for a region read back from disk, where nothing can be assumed. */
export function isScreenRegion(value: unknown): value is ScreenRegion {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Record<string, unknown>;
	return (
		isNumber(candidate.x) &&
		isNumber(candidate.y) &&
		isNumber(candidate.width) &&
		isNumber(candidate.height) &&
		candidate.width > 0 &&
		candidate.height > 0
	);
}

export function sameScreenRegion(
	left: ScreenRegion | null | undefined,
	right: ScreenRegion | null | undefined,
): boolean {
	if (!left || !right) return left === right || (!left && !right);
	return (
		left.x === right.x &&
		left.y === right.y &&
		left.width === right.width &&
		left.height === right.height
	);
}

/**
 * What the HUD and Record mode call a region take: the display it lives on, and its size.
 *
 * The size rather than "Region" alone, because two region takes on the same display are
 * otherwise indistinguishable in a control that has no room for more words.
 */
export function screenRegionLabel(displayName: string, region: ScreenRegion): string {
	return `${displayName} · ${region.width}×${region.height}`;
}

/**
 * What one overlay window sends back after a drag: which display it covers, and the rectangle
 * in that window's own points (the overlay is exactly its display, origin at the window's
 * top-left).
 */
export type ScreenRegionDrag = {
	displayId: number;
	x: number;
	y: number;
	width: number;
	height: number;
};

/**
 * The drag in global screen points, or null when it is too small to record.
 *
 * `windowOrigin` is where the overlay window actually is, which is not always where the display
 * is: macOS clamps a window to the screen's visible frame, so a menu bar can sit above one that
 * was created at the display's own origin. Taking the origin from the window keeps every
 * selection right either way. `displayBounds` is only the clip, because a drag cannot select
 * pixels that are not there.
 */
export function toGlobalScreenRegion(
	raw: unknown,
	windowOrigin: { x: number; y: number },
	displayBounds: ScreenRegion,
): ScreenRegion | null {
	if (typeof raw !== "object" || raw === null) return null;
	const drag = raw as Record<string, unknown>;
	if (!isNumber(drag.x) || !isNumber(drag.y)) return null;
	return normalizeScreenRegion(
		{
			x: drag.x + windowOrigin.x,
			y: drag.y + windowOrigin.y,
			width: drag.width,
			height: drag.height,
		},
		displayBounds,
	);
}

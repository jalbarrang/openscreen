import { useCallback, useEffect, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { MIN_SCREEN_REGION } from "../../../electron/screen-region";

type DragRect = { x: number; y: number; width: number; height: number };

/** A drag smaller than the floor was a click: it selects nothing and leaves the mode open. */
function regionIsUsable(candidate: DragRect): boolean {
	return candidate.width >= MIN_SCREEN_REGION && candidate.height >= MIN_SCREEN_REGION;
}

/** The rectangle a pair of points describes, whichever way round they were dragged. */
function rectFromPoints(from: { x: number; y: number }, to: { x: number; y: number }): DragRect {
	return {
		x: Math.round(Math.min(from.x, to.x)),
		y: Math.round(Math.min(from.y, to.y)),
		width: Math.round(Math.abs(to.x - from.x)),
		height: Math.round(Math.abs(to.y - from.y)),
	};
}

/**
 * The drag-to-select overlay for a region take: one per display, sized to that display.
 *
 * Everything here is in this window's own CSS pixels, which are points on this display, so the
 * rectangle goes back to the main process as a plain window-local rect. Main is what knows
 * where the window ended up on the desktop — it may not be the display's own origin, if macOS
 * clamped it — so nothing here has to. Nothing is captured until a take starts, so the overlay
 * is gone by then: it cannot end up in the recording.
 */
export function RegionSelector() {
	const t = useScopedT("launch");
	const [rect, setRect] = useState<DragRect | null>(null);
	const origin = useRef<{ x: number; y: number } | null>(null);
	// Which display this overlay covers, from the main process that placed it here. The drag
	// stays relative to this window; main is what knows where the window sits on the desktop.
	const displayId = Number(new URLSearchParams(window.location.search).get("displayId"));

	const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		origin.current = { x: event.clientX, y: event.clientY };
		setRect({ x: event.clientX, y: event.clientY, width: 0, height: 0 });
	};

	useEffect(() => {
		const handlePointerMove = (event: PointerEvent) => {
			const from = origin.current;
			if (!from) return;
			setRect(rectFromPoints(from, { x: event.clientX, y: event.clientY }));
		};
		const handlePointerUp = (event: PointerEvent) => {
			const from = origin.current;
			if (!from) return;
			origin.current = null;
			const candidate = rectFromPoints(from, { x: event.clientX, y: event.clientY });
			setRect(regionIsUsable(candidate) ? candidate : null);
			if (regionIsUsable(candidate) && Number.isFinite(displayId)) {
				window.electronAPI?.confirmScreenRegion?.({ displayId, ...candidate });
			}
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			// A drag in progress is cancelled first: the second Escape leaves the mode.
			if (origin.current) {
				origin.current = null;
				setRect(null);
				return;
			}
			window.electronAPI?.cancelScreenRegion?.();
		};
		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
		window.addEventListener("keydown", handleKeyDown);
		return () => {
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
			window.removeEventListener("keydown", handleKeyDown);
		};
	}, [displayId]);

	const close = useCallback(() => window.electronAPI?.cancelScreenRegion?.(), []);

	return (
		<div
			data-testid="region-selector-root"
			role="presentation"
			className={`fixed inset-0 cursor-crosshair overflow-hidden select-none ${
				rect ? "" : "bg-black/40"
			}`}
			onPointerDown={handlePointerDown}
			onDoubleClick={close}
		>
			{rect && rect.width > 0 && rect.height > 0 ? (
				<div
					data-testid="region-selector-selection"
					className="absolute border border-white/90"
					style={{
						left: rect.x,
						top: rect.y,
						width: rect.width,
						height: rect.height,
						// One huge shadow dims everything outside the hole: the selected area keeps
						// the screen's own brightness, which is what makes the outline readable.
						boxShadow: "0 0 0 100vmax rgba(0,0,0,0.45)",
					}}
				>
					<span
						className="absolute left-0 top-full mt-2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums"
						style={{ whiteSpace: "nowrap" }}
					>
						{rect.width} × {rect.height}
					</span>
				</div>
			) : (
				<div className="pointer-events-none absolute inset-0 flex items-center justify-center">
					<p className="rounded-[10px] bg-black/75 px-4 py-2 text-center text-[13px] font-medium text-white">
						{t("regionSelector.dragHint")}
					</p>
				</div>
			)}
		</div>
	);
}

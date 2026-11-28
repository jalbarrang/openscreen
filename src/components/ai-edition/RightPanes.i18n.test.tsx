// @vitest-environment jsdom
// Guards the right-rail settings panes against untranslated strings creeping
// back in: every pane used to hardcode its English labels (title, tabs, slider
// labels, help popover), so switching the app locale left the whole inspector
// in English. These render each pane under a non-English locale and assert the
// localized text is what actually reaches the DOM.

import "@testing-library/jest-dom";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { LOCALE_STORAGE_KEY } from "@/i18n/config";
import { CursorPane, LayoutPane, TranscriptPane, VideoEffectsPane } from "./RightPanes";

function renderIn(locale: string, ui: ReactElement) {
	localStorage.setItem(LOCALE_STORAGE_KEY, locale);
	return render(<I18nProvider>{ui}</I18nProvider>);
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe("right-rail panes are localized", () => {
	it("renders the background section of the effects pane in Spanish", () => {
		// Background stopped being its own pane when the two facets merged; it is a section
		// of the effects pane now, so the same strings must survive under the new heading.
		renderIn("es", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "Composición" })).toBeInTheDocument();
		expect(screen.getAllByText("Fondo").length).toBeGreaterThan(0);
		expect(screen.getByRole("button", { name: "Ayuda" })).toBeInTheDocument();
	});

	it("renders the background picker in Spanish", () => {
		renderIn("es", <VideoEffectsPane />);
		expect(screen.getByRole("button", { name: "Subir personalizado" })).toBeInTheDocument();
		// wallpaper swatches interpolate their index through the catalog
		expect(screen.getByRole("button", { name: "Fondo 1" })).toBeInTheDocument();
	});

	it("renders the video-effects pane in Spanish", () => {
		renderIn("es", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "Composición" })).toBeInTheDocument();
		expect(screen.getByText("Desenfoque de movimiento")).toBeInTheDocument();
		expect(screen.getByText("Sombra")).toBeInTheDocument();
		// the merged pane's own section headers
		expect(screen.getByText("Marco")).toBeInTheDocument();
		expect(screen.getByText("Movimiento")).toBeInTheDocument();
	});

	it("renders the layout pane in Spanish", () => {
		renderIn("es", <LayoutPane />);
		expect(screen.getByRole("heading", { name: "Disposición de cámara" })).toBeInTheDocument();
		// the preset tiles are named from the shared layout.* catalog
		expect(screen.getByRole("button", { name: "Imagen en imagen" })).toBeInTheDocument();
	});

	it("renders the cursor pane in Spanish", () => {
		renderIn("es", <CursorPane />);
		expect(screen.getByRole("heading", { name: "Cursor" })).toBeInTheDocument();
		expect(screen.getByText("Suavizado")).toBeInTheDocument();
		expect(screen.getByText("Rebote al clic")).toBeInTheDocument();
		expect(screen.getByText("Ocultar si está inactivo")).toBeInTheDocument();
		expect(screen.getByText("Cursor 3D")).toBeInTheDocument();
	});

	it("falls back to English when the locale is English", () => {
		renderIn("en", <VideoEffectsPane />);
		expect(screen.getByRole("heading", { name: "Composition" })).toBeInTheDocument();
		expect(screen.getByText("Blur background")).toBeInTheDocument();
	});

	it("renders the transcript pane title as 'Transcripción' in Spanish", () => {
		const noop = () => {
			/* noop */
		};
		renderIn(
			"es",
			<TranscriptPane
				clips={[]}
				audioTracks={[]}
				transcripts={[]}
				assets={[]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={noop}
				onTrimTimelineSpan={noop}
				onRemoveTrimRanges={noop}
				onSetWordText={noop}
				onInsertWord={noop}
				onRemoveWords={noop}
				onTranscribe={noop}
				canTranscribe={false}
				isTranscribing={false}
			/>,
		);
		expect(screen.getByRole("heading", { name: "Transcripción" })).toBeInTheDocument();
	});

	it("renders the transcript pane title as 'Transcript' in English", () => {
		const noop = () => {
			/* noop */
		};
		renderIn(
			"en",
			<TranscriptPane
				clips={[]}
				audioTracks={[]}
				transcripts={[]}
				assets={[]}
				trimRanges={[]}
				busyAssetIds={[]}
				onSeek={noop}
				onTrimTimelineSpan={noop}
				onRemoveTrimRanges={noop}
				onSetWordText={noop}
				onInsertWord={noop}
				onRemoveWords={noop}
				onTranscribe={noop}
				canTranscribe={false}
				isTranscribing={false}
			/>,
		);
		expect(screen.getByRole("heading", { name: "Transcript" })).toBeInTheDocument();
	});
});

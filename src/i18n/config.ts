export const DEFAULT_LOCALE = "en" as const;
// A self-build keeps English and Spanish only; the other 14 locales were removed from
// src/i18n/locales rather than left to ship unused.
export const SUPPORTED_LOCALES = ["en", "es"] as const;
export const I18N_NAMESPACES = [
	"common",
	"dialogs",
	"editor",
	"launch",
	"settings",
	"shortcuts",
	"timeline",
] as const;

export type Locale = string;
export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export const LOCALE_STORAGE_KEY = "openscreen-locale";

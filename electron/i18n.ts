// Lightweight i18n for the Electron main process.
// Imports the same JSON translation files used by the renderer.
//
// A self-build ships English and Spanish only; the other locales were removed from
// src/i18n/locales. Adding one back means adding its two imports, its entry in
// `messages`, and its tag in `SUPPORTED` below.

import commonEn from "../src/i18n/locales/en/common.json";
import dialogsEn from "../src/i18n/locales/en/dialogs.json";
import commonEs from "../src/i18n/locales/es/common.json";
import dialogsEs from "../src/i18n/locales/es/dialogs.json";

const SUPPORTED = ["en", "es"] as const;

type Locale = (typeof SUPPORTED)[number];
type Namespace = "common" | "dialogs";
type MessageMap = Record<string, unknown>;

const messages: Record<Locale, Record<Namespace, MessageMap>> = {
	en: { common: commonEn, dialogs: dialogsEn },
	es: { common: commonEs, dialogs: dialogsEs },
};

let currentLocale: Locale = "en";

const isLocale = (locale: string): locale is Locale =>
	(SUPPORTED as readonly string[]).includes(locale);

export function setMainLocale(locale: string) {
	if (isLocale(locale)) currentLocale = locale;
}

export function getMainLocale(): Locale {
	return currentLocale;
}

function getMessageValue(obj: unknown, dotPath: string): string | undefined {
	const keys = dotPath.split(".");
	let current: unknown = obj;
	for (const key of keys) {
		if (current == null || typeof current !== "object") return undefined;
		current = (current as Record<string, unknown>)[key];
	}
	return typeof current === "string" ? current : undefined;
}

function interpolate(str: string, vars?: Record<string, string | number>): string {
	if (!vars) return str;
	return str.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(vars[key] ?? `{{${key}}}`));
}

export function mainT(
	namespace: Namespace,
	key: string,
	vars?: Record<string, string | number>,
): string {
	const value =
		getMessageValue(messages[currentLocale]?.[namespace], key) ??
		getMessageValue(messages.en?.[namespace], key);

	if (value == null) return `${namespace}.${key}`;
	return interpolate(value, vars);
}

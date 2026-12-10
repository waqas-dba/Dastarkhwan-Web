import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import ur from "./ur.json";

export type AppLanguage = "en" | "ur";

/** i18n scaffolding from day one. English is the complete source; Urdu covers
 *  the customer storefront and the key tenant flows (auth, navigation, order
 *  actions) — remaining strings fall back to English, never to a blank. */
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ur: { translation: ur } },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export function applyLanguage(lang: AppLanguage): void {
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang === "ur" ? "ur" : "en";
  document.documentElement.dir = lang === "ur" ? "rtl" : "ltr";
  document.body.style.fontFamily =
    lang === "ur"
      ? '"Noto Sans Arabic", Inter, system-ui, sans-serif'
      : "";
  try {
    localStorage.setItem("dk.lang", lang);
  } catch {
    /* ignore — language preference is not session data */
  }
}

export function initialLanguage(): AppLanguage {
  try {
    return localStorage.getItem("dk.lang") === "ur" ? "ur" : "en";
  } catch {
    return "en";
  }
}

export default i18n;

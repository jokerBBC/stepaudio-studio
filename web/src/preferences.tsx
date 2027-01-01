import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  translate,
  translateText,
  type Locale,
  type MessageKey,
  type MessageParams,
} from "./i18n";

export type { Locale } from "./i18n";
export type Theme = "dark" | "warm";

interface PreferencesValue {
  locale: Locale;
  theme: Theme;
  setLocale: (locale: Locale) => void;
  toggleTheme: () => void;
  t: (key: MessageKey, params?: MessageParams) => string;
  translateText: (text: string) => string;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

function defaultLocale(): Locale {
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function storedLocale(): Locale {
  const override = new URLSearchParams(window.location.search).get("locale");
  if (override === "en" || override === "zh") return override;
  const value = localStorage.getItem("stepaudio.locale");
  return value === "en" || value === "zh" ? value : defaultLocale();
}

function storedTheme(): Theme {
  if (new URLSearchParams(window.location.search).get("theme") === "warm") return "warm";
  return localStorage.getItem("stepaudio.theme") === "warm" ? "warm" : "dark";
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(storedLocale);
  const [theme, setTheme] = useState<Theme>(storedTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("stepaudio.theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    localStorage.setItem("stepaudio.locale", locale);
  }, [locale]);

  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
  const toggleTheme = useCallback(() => setTheme((current) => (current === "dark" ? "warm" : "dark")), []);
  const t = useCallback((key: MessageKey, params?: MessageParams) => translate(locale, key, params), [locale]);
  const localizeText = useCallback((text: string) => translateText(locale, text), [locale]);
  const value = useMemo(
    () => ({ locale, theme, setLocale, toggleTheme, t, translateText: localizeText }),
    [locale, theme, setLocale, toggleTheme, t, localizeText],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesValue {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error("PreferencesProvider is missing");
  return value;
}

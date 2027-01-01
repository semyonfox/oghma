import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import {
  createStyles,
  darkPalette,
  lightPalette,
  type Palette,
  type UiStyles,
} from "./palette";

type ThemeContextValue = {
  colors: Palette;
  styles: UiStyles;
  isDark: boolean;
  setWebTheme: (theme: "light" | "dark") => void;
};
const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [webTheme, setWebTheme] = useState<"light" | "dark" | null>(null);
  const isDark = (webTheme ?? systemScheme) === "dark";
  const colors = isDark ? darkPalette : lightPalette;
  const styles = useMemo(() => createStyles(colors), [colors]);
  const value = useMemo(
    () => ({ colors, styles, isDark, setWebTheme }),
    [colors, styles, isDark],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used within ThemeProvider.");
  return value;
}

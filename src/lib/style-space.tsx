import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type StyleSpace = "her" | "him" | "home";

type StyleSpaceContextValue = {
  space: StyleSpace;
  setSpace: (space: StyleSpace) => void;
};

const StyleSpaceContext = createContext<StyleSpaceContextValue | null>(null);

export function StyleSpaceProvider({ children }: { children: ReactNode }) {
  const [space, setSpaceState] = useState<StyleSpace>("her");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    // Storage can be unavailable (for example, in private browsing or when
    // the browser blocks site data). Never let a preference read crash the app.
    try {
      const saved = window.localStorage.getItem("offfeed-style-space");
      if (saved === "her" || saved === "him" || saved === "home") setSpaceState(saved);
    } catch {
      // Keep the default "her" space for this session.
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset["styleSpace"] = space;
    if (hydrated) {
      try {
        window.localStorage.setItem("offfeed-style-space", space);
      } catch {
        // The selected space still works in memory if persistence is blocked.
      }
    }
  }, [space, hydrated]);

  const setSpace = (nextSpace: StyleSpace) => setSpaceState(nextSpace);
  return <StyleSpaceContext.Provider value={{ space, setSpace }}>{children}</StyleSpaceContext.Provider>;
}

export function useStyleSpace() {
  const value = useContext(StyleSpaceContext);
  if (!value) throw new Error("useStyleSpace must be used within StyleSpaceProvider");
  return value;
}
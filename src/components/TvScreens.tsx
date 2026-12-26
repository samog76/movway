import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { enterScreen } from "@/lib/tv";

/**
 * Tells the remote about every route change: a new screen starts at its top,
 * and Back returns to the card that opened it. Renders nothing.
 */
export default function TvScreens() {
  const location = useLocation();
  const how = useNavigationType();
  const key = location.pathname + location.search;
  const cameBack = how === "POP" || (location.state as { back?: boolean } | null)?.back === true;

  useEffect(() => {
    if (how === "REPLACE" && !cameBack) {
      enterScreen(key, "same");
      return;
    }
    if (!cameBack) document.scrollingElement?.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    enterScreen(key, cameBack ? "back" : "new");
    // `how` and `cameBack` describe this location and change only with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);

  return null;
}

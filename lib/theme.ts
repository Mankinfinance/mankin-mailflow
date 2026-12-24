/**
 * Light or dark, chosen per person and remembered on their device.
 *
 * "system" follows the device's own setting. The choice applies inside
 * Mailflow only: forms, landing pages, surveys and the unsubscribe page
 * are seen by clients and always stay light.
 */

export type ThemeChoice = "light" | "dark" | "system";
export const THEME_KEY = "mailflow-theme";
export const THEME_EVENT = "mailflow:theme";

/** Run before the page paints, so a dark choice never flashes white. */
export const THEME_SCRIPT = `(function(){try{
var k=${JSON.stringify(THEME_KEY)};
function apply(){var c=localStorage.getItem(k)||"light";
var inApp=location.pathname.indexOf("/marketing")===0;
var dark=inApp&&(c==="dark"||(c==="system"&&matchMedia("(prefers-color-scheme: dark)").matches));
document.documentElement.setAttribute("data-theme",dark?"dark":"light");
document.documentElement.style.colorScheme=dark?"dark":"light";}
apply();window.__mfApplyTheme=apply;
matchMedia("(prefers-color-scheme: dark)").addEventListener("change",apply);
}catch(e){}})();`;

export function readTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "dark" || v === "system" ? v : "light";
  } catch {
    return "light";
  }
}

export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* Private window: the choice lasts for this page only. */
  }
  (window as unknown as { __mfApplyTheme?: () => void }).__mfApplyTheme?.();
  window.dispatchEvent(new Event(THEME_EVENT));
}

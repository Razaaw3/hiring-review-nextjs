import { useEffect } from "react";

/** The browser tab shows the page's main heading. Pass null while the page is loading. */
export function usePageTitle(heading: string | null) {
  useEffect(() => {
    if (heading) document.title = `${heading} · Hiring review`;
  }, [heading]);
}

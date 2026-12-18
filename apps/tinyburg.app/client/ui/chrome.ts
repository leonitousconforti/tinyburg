import type { Html } from "effect/ui/html";

// The shared page furniture moved to the component library; this module
// re-exports it so pages keep their one import site, and keeps what is
// genuinely this app's own.
export {
    appBackLink,
    articleBackLink,
    articleHeading,
    bullet,
    card,
    dangerButton,
    quietButton,
} from "@tinyburg/shared-ui/Chrome";

/** The drifting cloud background. Rendered once in the app shell so the
 *  animation keeps its place across route changes. */
export const clouds = <M>(h: Html.H<M>) =>
    h.div
        .class("clouds")
        .children(h.div.class("cloud cloud-1"), h.div.class("cloud cloud-2"), h.div.class("cloud cloud-3"));

/** How an action went, above the content it was about. */
export const banner = <M>(h: Html.H<M>, tone: "notice" | "problem", text: string) =>
    h.p
        .class(
            tone === "notice"
                ? "font-mono border-sky-blue bg-sky-light/40 text-sky-dark rounded-lg border-2 px-4 py-3 text-lg"
                : "font-mono rounded-lg border-2 border-red-300 bg-red-50 px-4 py-3 text-lg text-red-700"
        )
        .attr("role", "status")
        .children(text);

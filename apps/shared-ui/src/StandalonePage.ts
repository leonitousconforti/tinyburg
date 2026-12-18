/**
 * The one-card pages that are served outside the single page applications.
 *
 * A handful of pages cannot be SPA routes. The OIDC consent screen runs during
 * a third-party authorization, where the browser holds no access token for a
 * SPA to authenticate with; the Discord `/link` callback is a bare redirect
 * that lands on whichever device finished the round trip. They are rendered on
 * the server, and they are all the same card on the same sky-blue background.
 *
 * The stylesheet is a real `.css` file next to this one, and it is served
 * rather than inlined, so nothing here touches the filesystem. It is still
 * meant for a server: it renders documents and builds http responses.
 *
 * @since 1.0.0
 */

import type { View } from "effect/ui";

import { Effect, Schema as S } from "effect";
import { HttpServerResponse } from "effect/http";
import { Head } from "effect/ui";
import { Html, HtmlHead, HtmlServer } from "effect/ui/html";

/**
 * What the views here are written with: they are read once and posted from, so
 * they send no messages.
 *
 * @since 1.0.0
 * @category Models
 */
export type H = Html.H<never>;

/**
 * Where the stylesheet is expected to be served from.
 *
 * A served file rather than an inlined blob: the shell stays small, the css
 * stays a real `.css` file with an editor that understands it, and a visitor
 * who sees two of these pages downloads it once. The cost is that every app
 * rendering a standalone page has to answer this path - see
 * {@link stylesheetFile}.
 *
 * @since 1.0.0
 * @category Styles
 */
export const STYLESHEET_HREF = "/standalone.css";

/**
 * The stylesheet on disk, for an app to serve at {@link STYLESHEET_HREF}.
 *
 * A `URL` rather than a read: resolving it costs nothing and leaves the
 * decision about how to serve a file to the server that has an http layer,
 * rather than making this module reach for the filesystem at import time.
 *
 * @since 1.0.0
 * @category Styles
 */
export const stylesheetFile = new URL("./StandalonePage.css", import.meta.url);

/**
 * Renders a standalone page into its document.
 *
 * There are no scripts and no render state in it. Every page built on this is a
 * heading, some text and at most a form of submit buttons, so there is nothing
 * for a browser to take over, and it behaves the same with scripting turned
 * off.
 */
const documentOf = (page: HtmlServer.Rendered<unknown>, favicon: boolean): string => `<!doctype html>
<html ${page.htmlAttributes}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width" />
${page.head}
${favicon ? '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />\n' : ""}<link rel="stylesheet" href="${STYLESHEET_HREF}" />
</head>
<body>
${page.html}
</body>
</html>`;

/**
 * The card every standalone page sits in.
 *
 * `centered` is for a card that is only a heading and a sentence; one with a
 * list or a form left-aligns its content and centers the parts it chooses.
 *
 * @since 1.0.0
 * @category Views
 */
export const card = <C extends View.Children<never>>(h: H, options: { readonly centered?: boolean }, children: C) =>
    h.main.class("card", options.centered === true && "centered").children(children);

/**
 * The lead line under a heading, when the card carries more below it.
 *
 * @since 1.0.0
 * @category Views
 */
export const lead = (h: H, text: string) => h.p.class("lead").children(text);

/**
 * A footnote under everything else, such as where a form will send you.
 *
 * @since 1.0.0
 * @category Views
 */
export const footnote = (h: H, text: string) => h.p.class("footnote").children(text);

/**
 * The list of things a page is asking the visitor to agree to.
 *
 * @since 1.0.0
 * @category Views
 */
export const permissions = (h: H, items: ReadonlyArray<string>) =>
    h.ul.class("permissions").children(items.map((item) => h.li(`✅ ${item}`)));

/**
 * A form of submit buttons, one per answer.
 *
 * Every standalone page that asks anything asks it as a plain form post, so
 * that the page works with scripting turned off. `name` and `value` are what
 * tell the handler which button was pressed.
 *
 * @since 1.0.0
 * @category Views
 */
export const actions = (
    h: H,
    options: {
        readonly action: string;
        readonly hidden?: Readonly<Record<string, string>> | undefined;
        readonly name: string;
        readonly buttons: ReadonlyArray<{
            readonly value: string;
            readonly label: string;
            readonly variant: "primary" | "secondary";
        }>;
    }
) =>
    h.form
        .attrs({ method: "post", action: options.action })
        .class("actions")
        .children(
            Object.entries(options.hidden ?? {}).map(([name, value]) => h.input.attrs({ type: "hidden", name, value })),
            options.buttons.map((button) =>
                h.button
                    .class(button.variant)
                    .attrs({ type: "submit", name: options.name, value: button.value })
                    .children(button.label)
            )
        );

/**
 * One page: what goes in its card, and what its document says about it.
 *
 * @since 1.0.0
 * @category Models
 */
export interface Page {
    readonly title: string;
    /** Stamped on `<html lang>`, so a screen reader announces the right language. */
    readonly language: string;
    readonly view: (h: H) => View.Content<never>;
    readonly favicon?: boolean | undefined;
}

/**
 * Renders a standalone page to a complete HTML document.
 *
 * The page needs nothing and runs nothing, so a render that failed means its
 * view threw. That is a bug in the view rather than a condition the request
 * could recover from, so it is a defect.
 *
 * @since 1.0.0
 * @category Rendering
 */
export const render = (page: Page): Effect.Effect<string> => {
    const component = Html.component({ name: "StandalonePage", model: S.Struct({}), message: S.Never }).make({
        init: () => ({}),
        update: ($) => $.model,
        head: () => [Head.title(page.title), HtmlHead.lang(page.language)],
        view: page.view,
    });

    return HtmlServer.renderToHtml(component, {}).pipe(
        Effect.tap((rendered) => (rendered.model === undefined ? Effect.die(rendered.failures) : Effect.void)),
        Effect.map((rendered) => documentOf(rendered, page.favicon ?? false))
    );
};

/**
 * A page that is a heading and a sentence, and nothing else.
 *
 * The shape every outcome page ends up being: a refusal, a confirmation, a
 * "that link has expired". Both fields are plain text, and the view is what
 * turns them into markup - which is also what escapes them.
 *
 * @since 1.0.0
 * @category Models
 */
export interface Notice {
    /** Stamped on `<html lang>`, so a screen reader announces the right language. */
    readonly language: string;
    readonly title: string;
    readonly body: string;
}

const noticePage = (notice: Notice, favicon: boolean | undefined): Page => ({
    title: `${notice.title} | Tinyburg`,
    language: notice.language,
    view: (h) => card(h, { centered: true }, [h.h1(notice.title), h.p(notice.body)]),
    favicon,
});

/**
 * Renders a standalone page and wraps it in a response.
 *
 * Preferred over calling {@link render} and building the response by hand. The
 * caching headers are a property of how these pages choose their content, not a
 * decision each route should be making again: `no-store`, because every page
 * built on this is about one visitor's one request - an authorization they are
 * deciding on, a link that was just made, a refusal for a request that has
 * already been answered - none of it worth keeping and some of it worth not
 * keeping; and `vary`, because the language comes from `Accept-Language`, so a
 * shared cache that ignored it could hand one visitor's page to the next.
 *
 * @since 1.0.0
 * @category Rendering
 */
export const respond = (
    page: Page,
    options?: { readonly status?: number | undefined }
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
    Effect.map(render(page), (html) =>
        HttpServerResponse.html(html).pipe(
            HttpServerResponse.setStatus(options?.status ?? 200),
            HttpServerResponse.setHeaders({ "cache-control": "no-store", vary: "accept-language" })
        )
    );

/**
 * Renders a heading-and-a-sentence page and wraps it in a response.
 *
 * @since 1.0.0
 * @category Rendering
 */
export const respondNotice = (
    notice: Notice,
    options?: { readonly favicon?: boolean | undefined; readonly status?: number | undefined }
): Effect.Effect<HttpServerResponse.HttpServerResponse> => respond(noticePage(notice, options?.favicon), options);

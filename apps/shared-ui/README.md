# @tinyburg/shared-ui

The internal component library for tinyburg's [Effect UI](https://ui.effect.website) apps: the pixel theme, page furniture (cards, buttons, banners, back links), icons, and what it takes to render an app on the server and hydrate it in the browser. Private for now.

## Using it

Add the workspace dependency, then wire up both halves:

**Styles**, in the app's global css:

```css
@import "tailwindcss";
@import "@tinyburg/shared-ui/theme.css";
@source "../../node_modules/@tinyburg/shared-ui/src";
```

The `@source` line matters: component classes live in this package's TypeScript, and tailwind only generates utilities for files it scans. Adjust the relative path to reach the app's `node_modules` from the css file. App-specific tokens go in the app's own `@theme` block, which composes with the shared one.

**Views**, which are plain functions that take the app's `h` and are generic over its message type:

```ts
import { banner, card, primaryButton } from "@tinyburg/shared-ui/Chrome";
import { towerIcon } from "@tinyburg/shared-ui/Icons";
```

## Server rendering

`ServerRendering` is the server half of an app. Vite builds only the browser
bundle, into `dist/client`. The app's server imports the same root component
the browser mounts, and mounts this layer after its own routes:

```ts
ServerRendering.layer({ app: App, routes: AppRoute, dist: new URL("../dist/", import.meta.url) });
```

A GET for a file under `dist/client` gets the file, and every other GET gets a
page rendered into the built `index.html`. That file is read for each page, so
the server can start before the first build lands.

`Hydration` is the browser half, and the whole of an app's `entry.ts`:

```ts
Hydration.layer(App).pipe(Layer.provide(Hydration.browser(AppRoute)), Layer.launch, Effect.runFork);
```

The server does not forward a visitor's cookies, so a query about the visitor
has to be `server: false`. Nothing a page holds is written to the browser's
history, where it would outlive the visitor's session.

`Testing` stands in for the browser and the network in an app's tests.

## Standalone pages

`StandalonePage` is for server-rendered pages that are not part of any SPA. The
OIDC consent screen runs during a third-party authorization, where the browser
holds no access token for a SPA to authenticate with; the Discord `/link`
callback is a bare redirect landing on whichever device finished the round
trip. They are all the same card on the same sky-blue background.

They cannot use the Tailwind half of this package: a SPA's stylesheet is served
under a content-hashed name, and is far too much for six lines of text. So this
module ships its own small `StandalonePage.css`, and every app that renders a
standalone page serves `stylesheetFile` at `STYLESHEET_HREF`.

```ts
import * as StandalonePage from "@tinyburg/shared-ui/StandalonePage";

// A heading and a sentence, which most outcome pages are.
StandalonePage.respondNotice({ language: "en", title: "Linked", body: "..." });

// Anything else composes the pieces into its own view.
StandalonePage.respond({
    title: "Allow access?",
    language: "en",
    view: (h) => StandalonePage.card(h, {}, [h.h1("Allow access?"), StandalonePage.lead(h, "...")]),
});
```

The pieces are `card`, `lead`, `footnote`, `permissions` (the list of things a
page is asking you to agree to) and `actions` (a form of submit buttons, one per
answer). These pages ship no script, so they behave the same with scripting
turned off.

This module is server-only, and nothing in a browser bundle may import it.
`stylesheetFile` is resolved next to the module, which works because this
package's `exports` point at `./src/*`.

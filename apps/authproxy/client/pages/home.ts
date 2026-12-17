import type { Html } from "effect/ui/html";

import type { HomeMessages } from "../messages/types.ts";

import { card, primaryButton } from "@tinyburg/shared-ui/Chrome";
import { codeBlock } from "@tinyburg/shared-ui/Code";

import { AppRoute } from "../routes.ts";

const sectionHeading = <M>(h: Html.H<M>, text: string) =>
    h.h2.class("font-pixel mb-3 text-[0.7rem] text-gray-800").children(text);

/**
 * The front page carries everything an unauthenticated visitor can use: what
 * the proxy is, the public test keys, and the way in.
 */
export const homeView = <M>(h: Html.H<M>, msgs: HomeMessages, signedIn: boolean) =>
    h.div.class("relative z-10 flex min-h-screen flex-col items-center gap-6 p-8 pt-16").children(
        h.div.class("flex w-full max-w-3xl flex-col gap-6").children(
            h.div
                .class("text-center")
                .children(
                    h.h1.class("font-pixel text-dark-blue mb-3 text-xl").children(msgs.title),
                    h.p.class("font-mono text-2xl text-white/90").children(msgs.tagline)
                ),
            h.div.class("flex justify-center").children(
                signedIn
                    ? h.a
                          .class(primaryButton + " no-underline")
                          .attr("href", "/keys")
                          .children(msgs.manageKeys)
                    : h.a
                          .class(primaryButton + " no-underline")
                          .attr("href", AppRoute.Login.href({ search: { returnTo: "/keys" } }))
                          .children(msgs.signIn)
            ),
            h.section
                .class(card)
                .children(
                    sectionHeading(h, msgs.howItWorksHeading),
                    h.p.class("font-mono mb-4 text-xl text-gray-700").children(msgs.howItWorksIntro),
                    codeBlock(
                        h,
                        "sh",
                        `curl -H "Authorization: Bearer <your-key>" \\\n     https://authproxy.tinyburg.app/player_details/tt/:playerId`
                    ),
                    h.p.class("font-mono mt-4 text-xl text-gray-700").children(msgs.howItWorksScopes)
                ),
            h.section
                .class(card)
                .children(
                    sectionHeading(h, msgs.sdkHeading),
                    h.p
                        .class("font-mono mb-4 text-xl text-gray-700")
                        .children(
                            msgs.sdkIntroBefore,
                            h.a
                                .class("text-sky-dark underline")
                                .attr("href", "https://www.npmjs.com/package/@tinyburg/tinytower-sdk")
                                .children("@tinyburg/tinytower-sdk"),
                            msgs.sdkIntroAfter
                        ),
                    h.div
                        .class("flex flex-col gap-2")
                        .children(
                            codeBlock(h, "sh", "npm install @tinyburg/tinytower-sdk @tinyburg/nimblebit-sdk effect"),
                            codeBlock(
                                h,
                                "ts",
                                [
                                    `import { NodeCrypto } from "@effect/platform-node";`,
                                    `import { NimblebitAuth, NimblebitConfig } from "@tinyburg/nimblebit-sdk";`,
                                    `import { TinyTower } from "@tinyburg/tinytower-sdk";`,
                                    `import { Config, Effect, Layer } from "effect";`,
                                    `import { FetchHttpClient } from "effect/http";`,
                                    ``,
                                    `const Live = Layer.merge(`,
                                    `    FetchHttpClient.layer,`,
                                    `    NimblebitAuth.layerTinyburgAuthProxyConfig({`,
                                    `        authKey: Config.Redacted("AUTH_KEY"),`,
                                    `    })`,
                                    `).pipe(Layer.provide(NodeCrypto.layerSecureRandom));`,
                                    ``,
                                    `const program = Effect.gen(function* () {`,
                                    `    const me = yield* NimblebitConfig.AuthenticatedPlayerConfig;`,
                                    `    const { visits } = yield* TinyTower.social_getVisits(me);`,
                                    `    yield* Effect.log(visits);`,
                                    `});`,
                                    ``,
                                    `Effect.runPromise(Effect.provide(program, Live));`,
                                ].join("\n")
                            )
                        ),
                    h.p.class("font-mono mt-4 text-xl text-gray-700").children(msgs.sdkOutro)
                ),
            h.section
                .class(card)
                .children(
                    sectionHeading(h, msgs.testKeysHeading),
                    h.p.class("font-mono mb-4 text-xl text-gray-700").children(msgs.testKeysIntro),
                    h.div
                        .class("flex flex-col gap-2")
                        .children(
                            codeBlock(h, "sh", "00000000-0000-0000-0000-000000000001   # no scopes"),
                            codeBlock(h, "sh", "00000000-0000-0000-0000-000000000002   # all read-only scopes")
                        ),
                    h.p.class("font-mono mt-4 text-xl text-gray-700").children(msgs.testKeysOutro)
                ),
            h.p
                .class("text-center font-mono text-lg text-white/80")
                .children(
                    msgs.footerBefore,
                    h.a.class("text-white underline").attr("href", "https://tinyburg.app").children("tinyburg.app"),
                    msgs.footerAfter
                )
        )
    );

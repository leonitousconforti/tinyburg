import { Effect, Layer, Schema as S } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";

import type { TowerLinkMessages } from "../messages/types.ts";

import { PlayerEmailSchema, PlayerIdSchema } from "@tinyburg/nimblebit-sdk/NimblebitConfig";
import { Language } from "@tinyburg/shared-ui/Internationalization";

import { Api, GetLinkedTowers } from "../backend.ts";
import { LinkableGame, linkableGameInfo } from "../linkableGames.ts";
import { messagesFor } from "../messages/index.ts";
import { AppNavigation } from "../routes.ts";
import { appBackLink } from "../ui/chrome.ts";

// MODEL

const TowerLinkPageModel = S.Struct({
    step: S.Literals(["link", "verify"]),
    // How the current step was entered, driving the slide animation.
    entered: S.Literals(["initial", "forward", "backward"]),
    friendCode: S.String,
    email: S.String,
    verificationCode: S.String,
    verified: S.Boolean,
    // What went wrong, which the view turns into copy.
    linkError: S.NullOr(S.Literals(["requestFailed"])),
    verifyError: S.NullOr(S.Literals(["verifyFailed", "resendFailed"])),
    // Whether the email was just sent again, which the resend button says for
    // a moment.
    resent: S.Boolean,
});
type TowerLinkPageModel = typeof TowerLinkPageModel.Type;

// MESSAGE

export const TowerLinkPageMessage = UiSchema.TaggedEnum({
    UpdatedFriendCode: { value: S.String },
    UpdatedEmail: { value: S.String },
    UpdatedVerificationCode: { value: S.String },
    SubmittedLinkForm: {},
    SucceededRequestCode: { friendCode: S.String, email: S.String },
    FailedRequestCode: {},
    SubmittedVerifyForm: {},
    SucceededVerify: {},
    FailedVerify: {},
    ClickedBack: {},
    ClickedResend: {},
    SucceededResend: {},
    FailedResend: {},
    CompletedResendCooldown: {},
});

// COMMAND

// The tinyburg api gives each game its own accounts group with the same
// shape; the wizard's game picks which one the link and verify calls go to.
const accountsGroup = (api: Api["Service"], game: LinkableGame) =>
    game === "tinytower" ? api.TinyTowerAccountsGroup : api.TinyTowerClassicAccountsGroup;

// Step one of the round trip with Nimblebit: asking to link a tower makes
// them email a verification code to the address its cloud save lives under.
// The friend code and email are branded schemas, so mistyped input fails
// here, before a request is made.
const requestVerificationCode = (api: Api["Service"], game: LinkableGame, friendCode: string, email: string) =>
    Effect.gen(function* () {
        const playerId = yield* S.decodeEffect(PlayerIdSchema)(friendCode);
        const playerEmail = yield* S.decodeEffect(PlayerEmailSchema)(email);
        yield* accountsGroup(api, game).LinkAccount({ payload: { playerId, email: playerEmail } });
    });

// Step two: presenting the emailed code proves the tower is theirs and links it.
const verifyAndLink = (api: Api["Service"], game: LinkableGame, friendCode: string, verificationCode: string) =>
    Effect.gen(function* () {
        const playerId = yield* S.decodeEffect(PlayerIdSchema)(friendCode);
        yield* accountsGroup(api, game).VerifyAccount({ params: { playerId }, payload: { verificationCode } });
    });

export class RequestCode extends Command.Service<RequestCode>()("tinyburg/RequestCode", {
    args: { game: LinkableGame, friendCode: S.String, email: S.String },
    success: TowerLinkPageMessage,
}) {
    static readonly layer = this.toLayer(
        Effect.map(
            Api,
            (api) =>
                ({ email, friendCode, game }) =>
                    requestVerificationCode(api, game, friendCode, email).pipe(
                        Effect.match({
                            onSuccess: () => TowerLinkPageMessage.SucceededRequestCode({ friendCode, email }),
                            onFailure: () => TowerLinkPageMessage.FailedRequestCode(),
                        })
                    )
        )
    );
}

export class VerifyAndLink extends Command.Service<VerifyAndLink>()("tinyburg/VerifyAndLink", {
    args: { game: LinkableGame, friendCode: S.String, verificationCode: S.String },
    success: TowerLinkPageMessage,
    invalidates: () => [GetLinkedTowers],
}) {
    static readonly layer = this.toLayer(
        Effect.map(
            Api,
            (api) =>
                ({ friendCode, game, verificationCode }) =>
                    verifyAndLink(api, game, friendCode, verificationCode).pipe(
                        Effect.match({
                            onSuccess: () => TowerLinkPageMessage.SucceededVerify(),
                            onFailure: () => TowerLinkPageMessage.FailedVerify(),
                        })
                    )
        )
    );
}

export class ResendCode extends Command.Service<ResendCode>()("tinyburg/ResendCode", {
    args: { game: LinkableGame, friendCode: S.String, email: S.String },
    success: TowerLinkPageMessage,
}) {
    static readonly layer = this.toLayer(
        Effect.map(
            Api,
            (api) =>
                ({ email, friendCode, game }) =>
                    requestVerificationCode(api, game, friendCode, email).pipe(
                        Effect.match({
                            onSuccess: () => TowerLinkPageMessage.SucceededResend(),
                            onFailure: () => TowerLinkPageMessage.FailedResend(),
                        })
                    )
        )
    );
}

// Resending rests for a moment after each attempt, whichever way it went.
const ResendCooldown = Command.make("ResendCooldown", {}, () =>
    Effect.as(Effect.sleep("2 seconds"), TowerLinkPageMessage.CompletedResendCooldown())
);

const FriendCodeInput = Html.ref("FriendCodeInput", "input");
const VerificationCodeInput = Html.ref("VerificationCodeInput", "input");

/** Focusing a step's first field has nothing to report back. */
const silent = () => Component.noop;

// COMPONENT

const TowerLinkPageDef = Html.component({
    name: "TowerLinkPage",
    // The game this save is being linked from. The page is keyed by it, so
    // another game starts a wizard of its own.
    props: S.Struct({ language: Language, game: LinkableGame }),
    model: TowerLinkPageModel,
    message: TowerLinkPageMessage,
});

// UPDATE

const submittedLinkForm = TowerLinkPageDef.update("SubmittedLinkForm", ($) =>
    $.evolve({ linkError: null }).run(
        RequestCode.make({
            game: $.props.game,
            friendCode: $.model.friendCode.trim(),
            email: $.model.email.trim(),
        })
    )
);

const succeededRequestCode = TowerLinkPageDef.update("SucceededRequestCode", ($, { email, friendCode }) =>
    $.evolve({
        step: "verify",
        entered: "forward",
        // The form can have been edited since. The next step is about the tower
        // the code was asked for.
        friendCode,
        email,
        verificationCode: "",
        verifyError: null,
        resent: false,
    }).run(Command.interrupt(ResendCooldown), HtmlCommand.focus(VerificationCodeInput, silent))
);

const submittedVerifyForm = TowerLinkPageDef.update("SubmittedVerifyForm", ($) =>
    $.evolve({ verifyError: null }).run(
        VerifyAndLink.make({
            game: $.props.game,
            friendCode: $.model.friendCode,
            verificationCode: $.model.verificationCode.trim(),
        })
    )
);

const clickedResend = TowerLinkPageDef.update("ClickedResend", ($) =>
    $.run(
        ResendCode.make({
            game: $.props.game,
            friendCode: $.model.friendCode,
            email: $.model.email,
        })
    )
);

// VIEW

const submitButtonClass =
    "bg-gold shadow-pixel hover:shadow-pixel-hover font-pixel w-full cursor-pointer rounded-lg border-2 border-transparent px-6 py-4 text-sm text-gray-800 transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-x-0 disabled:hover:translate-y-0 disabled:hover:shadow-pixel";

const errorBox = <M>(h: Html.H<M>, message: string) =>
    h.div
        .class("rounded-lg border-2 border-red-300 bg-red-50 p-4")
        .attr("role", "alert")
        .children(h.p.class("font-mono text-lg text-red-700").children(message));

const fieldLabel = <M>(h: Html.H<M>, text: string) =>
    h.span.class("font-pixel text-[0.6rem] text-gray-500").children(text);

const fieldHint = <M>(h: Html.H<M>, text: string) => h.span.class("font-mono text-base text-gray-500").children(text);

const stepClass = ({ entered }: TowerLinkPageModel): string =>
    entered === "forward" ? "step-enter-forward" : entered === "backward" ? "step-enter-backward" : "";

const linkStep = TowerLinkPageDef.fragment(
    (h, msgs: TowerLinkMessages, model: TowerLinkPageModel, submitting: boolean) =>
        h.section
            .key("link")
            .class(stepClass(model))
            .children(
                h.form
                    .class("flex flex-col gap-6")
                    .on("submit", TowerLinkPageMessage.SubmittedLinkForm())
                    .children(
                        h.label.class("flex flex-col gap-2").children(
                            fieldLabel(h, msgs.friendCodeLabel),
                            h.input
                                .ref(FriendCodeInput)
                                .class(
                                    "font-mono rounded-lg border-2 border-gray-300 bg-white p-3 text-center text-3xl tracking-[0.4em] text-gray-800 uppercase focus:border-sky-blue focus:outline-none"
                                )
                                .attrs({
                                    id: "friend-code-input",
                                    type: "text",
                                    name: "friend-code",
                                    required: "",
                                    maxlength: "6",
                                    pattern: "[0-9A-Z]{1,6}",
                                    title: msgs.friendCodeTitle,
                                    placeholder: "ABC12",
                                    autocomplete: "off",
                                    autocapitalize: "characters",
                                    spellcheck: "false",
                                })
                                .value(model.friendCode)
                                .on("input", ({ value }) => TowerLinkPageMessage.UpdatedFriendCode({ value })),
                            fieldHint(h, msgs.friendCodeHint)
                        ),
                        h.label.class("flex flex-col gap-2").children(
                            fieldLabel(h, msgs.emailLabel),
                            h.input
                                .class(
                                    "font-mono rounded-lg border-2 border-gray-300 bg-white p-3 text-xl text-gray-800 focus:border-sky-blue focus:outline-none"
                                )
                                .attrs({
                                    id: "email-input",
                                    type: "email",
                                    name: "email",
                                    required: "",
                                    placeholder: "you@example.com",
                                    autocomplete: "email",
                                })
                                .value(model.email)
                                .on("input", ({ value }) => TowerLinkPageMessage.UpdatedEmail({ value })),
                            fieldHint(h, msgs.emailHint)
                        ),
                        model.linkError !== null && errorBox(h, msgs.errors[model.linkError]),
                        h.button
                            .class(submitButtonClass)
                            .attr("type", "submit")
                            .disabled(submitting)
                            .children(submitting ? msgs.sending : msgs.sendCode)
                    )
            )
);

const verifyStep = TowerLinkPageDef.fragment(
    (h, msgs: TowerLinkMessages, model: TowerLinkPageModel, submitting: boolean) =>
        h.section
            .key("verify")
            .class(stepClass(model))
            .children(
                h.div
                    .class("bg-sky-blue/10 border-sky-blue/20 mb-6 rounded-lg border-2 p-4")
                    .children(
                        h.p
                            .class("font-mono text-lg text-dark-blue")
                            .children(
                                msgs.sentCodeBefore,
                                h.strong.class("break-all").children(model.email),
                                msgs.sentCodeAfter
                            )
                    ),
                h.form
                    .class("flex flex-col gap-6")
                    .on("submit", TowerLinkPageMessage.SubmittedVerifyForm())
                    .children(
                        h.label.class("flex flex-col gap-2").children(
                            fieldLabel(h, msgs.codeLabel),
                            h.input
                                .ref(VerificationCodeInput)
                                .class(
                                    "font-mono rounded-lg border-2 border-gray-300 bg-white p-3 text-center text-3xl tracking-[0.4em] text-gray-800 focus:border-sky-blue focus:outline-none"
                                )
                                .attrs({
                                    id: "verification-code-input",
                                    type: "text",
                                    name: "verification-code",
                                    required: "",
                                    maxlength: "8",
                                    placeholder: "1234",
                                    inputmode: "numeric",
                                    autocomplete: "one-time-code",
                                    spellcheck: "false",
                                })
                                .value(model.verificationCode)
                                .on("input", ({ value }) => TowerLinkPageMessage.UpdatedVerificationCode({ value })),
                            fieldHint(h, msgs.codeHint)
                        ),
                        model.verifyError !== null && errorBox(h, msgs.errors[model.verifyError]),
                        h.button
                            .class(submitButtonClass)
                            .attr("type", "submit")
                            .disabled(submitting || model.verified)
                            .children(model.verified ? msgs.linked : submitting ? msgs.verifying : msgs.linkMyTower)
                    ),
                h.div.class("mt-6 flex items-center justify-between").children(
                    h.button
                        .class("font-mono text-sky-dark cursor-pointer text-lg hover:underline")
                        .attr("type", "button")
                        .on("click", TowerLinkPageMessage.ClickedBack())
                        .children(msgs.goBack),
                    h.button
                        .class(
                            "font-mono text-sky-dark cursor-pointer text-lg hover:underline disabled:cursor-not-allowed"
                        )
                        .attr("type", "button")
                        .disabled(h.isRunning(ResendCode) || h.isRunning(ResendCooldown))
                        .on("click", TowerLinkPageMessage.ClickedResend())
                        .children(model.resent ? msgs.sent : msgs.resend)
                )
            )
);

export const TowerLinkPageNoDeps = TowerLinkPageDef.make({
    init: () => ({
        step: "link",
        entered: "initial",
        friendCode: "",
        email: "",
        verificationCode: "",
        verified: false,
        linkError: null,
        verifyError: null,
        resent: false,
    }),
    update: {
        UpdatedFriendCode: ($, { value }) => $.evolve({ friendCode: value.toUpperCase().replaceAll(/[^0-9A-Z]/g, "") }),
        UpdatedEmail: ($, { value }) => $.evolve({ email: value }),
        UpdatedVerificationCode: ($, { value }) => $.evolve({ verificationCode: value }),

        SubmittedLinkForm: submittedLinkForm,
        SucceededRequestCode: succeededRequestCode,
        FailedRequestCode: ($) => $.evolve({ linkError: "requestFailed" }),

        SubmittedVerifyForm: submittedVerifyForm,
        SucceededVerify: ($) => $.evolve({ verified: true }).run(AppNavigation.TowerMe.push().pipe(Command.asNoop)),
        FailedVerify: ($) => $.evolve({ verifyError: "verifyFailed" }),

        ClickedBack: ($) =>
            $.evolve({ step: "link", entered: "backward" }).run(HtmlCommand.focus(FriendCodeInput, silent)),

        ClickedResend: clickedResend,
        SucceededResend: ($) => $.evolve({ resent: true }).run(ResendCooldown.make()),
        FailedResend: ($) => $.evolve({ verifyError: "resendFailed" }).run(ResendCooldown.make()),
        CompletedResendCooldown: ($) => $.evolve({ resent: false }),
    },
    view: (h, model) => {
        const msgs = messagesFor(h.props.language).towerLink;
        // Going back while a code is being verified does not free step one: the
        // answer may still take the visitor away from it.
        const submitting = h.isRunning(RequestCode) || h.isRunning(VerifyAndLink);

        return h.div
            .class("relative z-10 flex min-h-screen flex-col items-center justify-center p-8")
            .children(
                appBackLink(h, "/towers/@me", msgs.backToTowers),
                h.div
                    .class("bg-card-bg shadow-pixel-hover border-gold w-full max-w-md rounded-2xl border-3 p-8")
                    .children(
                        h.div
                            .class("mb-6 text-center")
                            .children(
                                h.h1.class("font-pixel mb-2 text-lg text-gray-800").children(msgs.heading),
                                h.p.class("font-mono text-xl text-gray-600").children(msgs.subheading),
                                h.p
                                    .class("font-pixel mt-3 text-[0.6rem] tracking-wider text-gray-400 uppercase")
                                    .children(linkableGameInfo[h.props.game].name)
                            ),
                        h.div
                            .class("mb-8 flex items-center gap-3")
                            .children(
                                h.div.class("bg-gold h-2 flex-1 rounded-full").attr("aria-hidden", "true"),
                                h.span
                                    .class("font-pixel shrink-0 text-[0.55rem] text-gray-500")
                                    .children(model.step === "link" ? msgs.step1 : msgs.step2),
                                h.div
                                    .class(
                                        `h-2 flex-1 rounded-full transition-colors duration-300 ${model.step === "verify" ? "bg-gold" : "bg-gray-300"}`
                                    )
                                    .attr("aria-hidden", "true")
                            ),
                        model.step === "link"
                            ? linkStep(h, msgs, model, submitting)
                            : verifyStep(h, msgs, model, submitting)
                    )
            );
    },
});

export const TowerLinkPage = TowerLinkPageNoDeps.pipe(
    Component.provide(
        Layer.mergeAll(RequestCode.layer, VerifyAndLink.layer, ResendCode.layer).pipe(Layer.provide(Api.layer))
    )
);

/**
 * How our applications send requests, and what they make of a refusal.
 *
 * @since 1.0.0
 */

import { Effect } from "effect";
import { HttpClient } from "effect/http";
import { AsyncResult } from "effect/reactivity";

/**
 * Lets every request that changes something finish once it has started.
 *
 * Leaving a page interrupts whatever it was waiting for. For a read that is
 * right, since nobody is left to look at the answer. A visitor who clicked
 * "sign out everywhere" and moved on still expects it to have happened.
 *
 * @since 1.0.0
 * @category Clients
 */
export const finishWrites: <E, R>(self: HttpClient.HttpClient.With<E, R>) => HttpClient.HttpClient.With<E, R> =
    HttpClient.transform((response, request) =>
        request.method === "GET" ? response : Effect.uninterruptible(response)
    );

/**
 * The `onChange` of a page's reads: `message` once one of them finds that the
 * session is over.
 *
 * @since 1.0.0
 * @category Queries
 */
export const onSignedOut =
    <M>(message: () => M) =>
    (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>): M | undefined =>
        AsyncResult.builder(result)
            .onWaiting(() => undefined)
            .onErrorTag("Unauthorized", message)
            .orElse(() => undefined);

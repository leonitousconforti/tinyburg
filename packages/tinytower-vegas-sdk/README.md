# @tinyburg/tinytower-vegas-sdk

The Tiny Tower Vegas api, for the authproxy.

Tiny Tower Vegas speaks Nimblebit's NBSync protocol under the game code `vegas`. Requests
are signed with `NimblebitAuth` from `@tinyburg/nimblebit-sdk`, using the
game's own secret salt, and the endpoints carry the `tinytowervegas` scopes
from `Scopes.ts`. Save data is returned as raw bytes, and gift elements,
friend meta values and snapshot payloads are still `Schema.Unknown`.

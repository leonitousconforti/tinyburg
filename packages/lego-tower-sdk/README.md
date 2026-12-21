# @tinyburg/lego-tower-sdk

The LEGO Tower api, for the authproxy.

LEGO Tower speaks Nimblebit's NBSync protocol under the game code `lt`. Requests
are signed with `NimblebitAuth` from `@tinyburg/nimblebit-sdk`, using the
game's own secret salt, and the endpoints carry the `legotower` scopes
from `Scopes.ts`. Save data is returned as raw bytes, and gift elements
and friend meta values are still `Schema.Unknown`.

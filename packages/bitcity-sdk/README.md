# @tinyburg/bitcity-sdk

The Bit City api, for the authproxy.

Bit City speaks Nimblebit's NBSync protocol under the game code `bc`. Requests
are signed with `NimblebitAuth` from `@tinyburg/nimblebit-sdk`, using the
game's own secret salt, and the endpoints carry the `bitcity` scopes
from `Scopes.ts`. Save data is returned as raw bytes, and gift elements
and friend meta values are still `Schema.Unknown`.

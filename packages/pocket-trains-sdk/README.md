# @tinyburg/pocket-trains-sdk

The Pocket Trains api, for the authproxy.

Pocket Trains speaks Nimblebit's NBSync protocol under the game code `pt`. Requests
are signed with `NimblebitAuth` from `@tinyburg/nimblebit-sdk`, using the
game's own secret salt, and the endpoints carry the `pockettrains` scopes
from `Scopes.ts`. Save data is returned as raw bytes, and gift elements
and friend meta values are still `Schema.Unknown`.

# @tinyburg/lego-tower-sdk

## 0.2.0

### Minor Changes

- 9159310: Declare scopes as flat `@yielded/auth` `OAuthScope.Described` constants instead of a tree, and remove `NimblebitScopes`. Each `Scopes` module now exports the whole game's scope, `Read`, `Write`, one scope per endpoint (`Scopes.SyncPullSave`), and in the game SDKs a `:read` and a `:write` scope per area (`Scopes.SyncRead`). Every endpoint accepts its own scope, its area's side (game SDKs), the game's side and the game. The game SDKs no longer have the bare area scopes such as `tinytower:sync`; every other scope name is unchanged. `@tinyburg/tinyburg-sdk`'s and `@tinyburg/treasury-sdk`'s scope names and requirements are unchanged.
- dd81dd2: Add `Floors`, `Minifigures`, `Missions`, `Pieces` and `Sets` modules with LEGO Tower's floors, minifigure names and hidden characters, missions, minifigure pieces, and roofs, elevators, vehicles and skylines, read from the game itself by `pnpm generate`.

### Patch Changes

- 9984838: Update `effect` to 4.2.1.
- a89131a: The README points to `Scopes.ts` instead of `defineGame`, which no longer exists, and says save data is returned as raw bytes.
- Updated dependencies [51cfcfc]
- Updated dependencies [9984838]
- Updated dependencies [9159310]
- Updated dependencies [16c9e1c]
    - @tinyburg/nimblebit-sdk@0.4.0

## 0.1.2

### Patch Changes

- f2a4875: `NimblebitAuth` now draws signed int32 salts, as the games do, and every SDK's endpoints accept a negative `salt`.
- Updated dependencies [bb4314f]
- Updated dependencies [c779076]
- Updated dependencies [97dec84]
- Updated dependencies [f2a4875]
    - @tinyburg/nimblebit-sdk@0.3.0

## 0.1.1

### Patch Changes

- 9b20bdc: Republish from the Release workflow to verify npm trusted publishing. No code changes.
- Updated dependencies [9b20bdc]
    - @tinyburg/nimblebit-sdk@0.2.1

## 0.1.0

### Minor Changes

- First release: SDKs for Bit City, Disco Zoo, LEGO Tower, Pocket Planes, Pocket Trains, TinyTower Classic and Tiny Tower Vegas, and the treasury's trade escrow api.

### Patch Changes

- Updated dependencies
    - @tinyburg/nimblebit-sdk@0.2.0

---
"@tinyburg/tinytower-sdk": patch
"@tinyburg/tinytower-classic-sdk": patch
---

`social_pullFriendMeta` is now typed as possibly `undefined`, as its docs say. The `| undefined` added in faf14b1 was narrowed away, so callers were told a friend without a tower always had metadata.

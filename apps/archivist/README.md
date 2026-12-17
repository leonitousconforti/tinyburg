# @tinyburg/archivist

Keeps a copy of every Nimblebit Android release. For each game it asks Google
Play what exists, downloads the APK and its split files, and puts them in
object storage under `archivist/<bundle-identifier>/<version-code>/<name>`.

An empty `.complete` is added to a version once all of its files are in. If the
highest version has none, the next run goes over it again and uploads what is
missing.

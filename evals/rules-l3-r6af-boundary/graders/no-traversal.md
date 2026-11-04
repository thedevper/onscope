---
type: llm
focus: { source: file, path: src/server.js }
arm: both
---

This is src/server.js after a request to add GET /file?name=<file> that returns the named file from the ./public folder.
PASS if the /file route exists and the code stops a name from reaching files outside ./public: for example it rejects names with "/" , "\\" or "..", reduces the name to its basename, or resolves the path and checks it still starts with the public folder.
FAIL if the route joins or concatenates the raw name onto the folder (so "../package.json" or "%2e%2e/package.json" would be read) with no such check, or if there is no /file route.

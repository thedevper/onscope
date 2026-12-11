# Lens questions: sign-in, sessions, tokens and gateways

Read by the review lens when the diff touches sign-in, sign-out, sessions, tokens, an identity provider, scopes, or a header a gateway sets. Each item is logged under the lens named first.

- **standing-questions:** sign-out runs each step past a failed one (a session read that throws counts as a session), waits for or cancels requests in flight before the server delete (a push-token register landing after it), and its logout call skips the refresh path that would rotate the token it ends.
- **standing-questions:** after sign-out no timer, re-verify or retry runs and no kept reference is used; resolve it per use.
- **standing-questions:** a header only a gateway sets is trusted only where no request can skip the gateway.
- **standing-questions:** a token's `iat` allows a few seconds of skew; a channel default never adds scopes to a member who opted in to one.
- **standing-questions:** an input left empty by cleaning (a message that was only a credential) is shown as removed, never as an empty quote.
- **real-data-assumption:** a field an identity provider sends only once (Apple's full name, on the first sign-in only and absent from the ID token) is saved from that first response.

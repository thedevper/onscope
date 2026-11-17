# Flows

<!-- One "## Flow name" section per user task. Each flow names who starts it and why (from the requirements), its
entry points, numbered steps with the screen and the user's action, and the error, empty and exit paths. The
Requirement line cites po-pm's acceptance criteria in qa-web's id form (R1 / AC1.2, AC1.3; another requirement after
";"); contract.mjs checks each id is live in qa/requirements.md when that file exists. A Mermaid
diagram helps when a flow branches. Research findings are labelled with their source: a session the person ran,
data they gave, or "assumption to test". -->

## Sign in

- **Requirement:** R1 / AC1.1, AC1.2
- **Who and why:** a returning user who wants their saved work.
- **Entry:** the "Sign in" link in the header; a protected page while signed out (return there after).
- **Steps:**
  1. Sign-in screen: the user enters email and password, or uses a passkey or password manager (paste and autofill always work; WCAG 3.3.8, no cognitive test).
  2. The user presses "Sign in"; the button shows "Signing in…".
  3. Success: the page the user came from, or the home screen.
- **Error paths:** wrong email or password: one message for both, above the form, focus moved to it; the email stays filled. Locked account: what happened and how to get back in.
- **Empty path:** none (the form starts empty by design).
- **Exit:** "Forgot password?" leads to the reset flow; Back returns to the previous page.

```mermaid
flowchart LR
  A[Header: Sign in] --> B[Sign-in screen]
  P[Protected page] --> B
  B -->|valid| C[Return to origin]
  B -->|invalid| E[Error above form] --> B
  B -->|forgot| R[Reset flow]
```

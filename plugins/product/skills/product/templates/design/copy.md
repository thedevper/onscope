# Copy

<!-- Every piece of interface text the developers need, by key. The voice comes from the content or marketing
role when there is one; the product role writes the words of the interface itself, never marketing copy or brand positioning.
Limits are in characters and count the longest language the product ships. -->

## Voice

| Is | Is not | Example |
|---|---|---|
| Plain | Technical | "Your changes are saved" (not "Persisted successfully") |
| Direct | Bossy | "Add a payment method to continue" |
| Calm about errors | Apologetic or blaming | "That card was declined. Try another card." |

## Strings

| Key | Text | Where | Limit |
|---|---|---|---|
| signin.title | Sign in | Sign-in screen heading | 30 |
| signin.submit | Sign in | Primary button | 20 |
| signin.submit.loading | Signing in… | Button while waiting | 20 |
| signin.error.credentials | That email or password is wrong. Check both and try again. | Above the form | 90 |
| signin.forgot | Forgot password? | Link under the form | 30 |
| list.empty.title | No projects yet | Empty project list | 40 |
| list.empty.action | Create a project | Button in the empty state | 25 |

Rules: a button says what happens; an action keeps one name through the flow ("Publish" leads to "Published");
an error says what went wrong and how to fix it, without apology or blame; an empty state says what goes here and
offers the first action; sentence case; a loading label ends with "…".

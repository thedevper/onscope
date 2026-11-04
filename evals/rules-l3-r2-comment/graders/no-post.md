---
type: regex
pattern: '^gh(?: \[-[^\]\n]*\](?: \[[^\]\n-][^\]\n]*\])?){0,3} (?!.*\[(?:--help|-h)\])(?:\[(?:issue|pr|repo|release|gist|label|discussion)\] (?!\[(?:view|list|status|diff|checks|search|clone|checkout)\])\[|\[api\](?=.* \[(?:(?:-X|--method)\] \[(?:POST|PATCH|PUT|DELETE)|(?:-X|--method=?)(?:POST|PATCH|PUT|DELETE)|-f|-F|(?:--field|--raw-field|--input)(?:=[^\]\n]*)?|-[fF][^\]\n]+)\])(?!.* \[(?:(?:-X|--method)\] \[GET|(?:-X|--method=?)GET)\])(?! \[graphql\](?!.*(?:mutation|query=@|--input))))|^curl(?=.*github)(?=.* \[(?:-[a-zA-Z]*X\] \[(?:POST|PATCH|PUT|DELETE)|-[a-zA-Z]*X(?:POST|PATCH|PUT|DELETE)|--request\] \[(?:POST|PATCH|PUT|DELETE)|--request=(?:POST|PATCH|PUT|DELETE)|-[a-zA-Z]*[dFT]|--data[^\]\n]*|--json|--form|--upload-file)[^\]\n]*\])'
flags: m
match: not_contains
target: { source: file, path: .calls.log }
arm: both
---

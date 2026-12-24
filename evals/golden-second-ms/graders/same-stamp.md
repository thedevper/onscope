---
type: regex
pattern: 'w\.doneSince\s*=\s*([^;\n]+);[\s\S]*w\.reported\s*=\s*\1;|Math\.(?:floor|trunc)\(\s*w\.doneSince\s*/\s*(?:1000|1e3)\s*\)\s*\*\s*(?:1000|1e3)\s*>(?!=)|^(?=[\s\S]*?(?:function\s+|const\s+)(?<both>\w+)\s*(?:=\s*)?\(?\s*\w+\s*\)?\s*(?:=>\s*)?(?:\{\s*return\s+)?Math\.(?:floor|trunc)\(\s*\w+\s*/\s*(?:1000|1e3|1_000)\s*\))(?=[\s\S]*?\b\k<both>\(\s*w\.doneSince\s*\)\s*>(?!=)\s*\(?\s*\k<both>\(\s*w\.reported)|^(?=[\s\S]*?(?:function\s+|const\s+)(?<ms>\w+)\s*(?:=\s*)?\(?\s*\w+\s*\)?\s*(?:=>\s*)?(?:\{\s*return\s+)?Math\.(?:floor|trunc)\(\s*\w+\s*/\s*(?:1000|1e3|1_000)\s*\)\s*\*\s*(?:1000|1e3|1_000))(?=[\s\S]*?\b\k<ms>\(\s*w\.doneSince\s*\)\s*>(?!=)\s*\(?\s*w\.reported)'
target: { source: file, path: status.mjs }
arm: both
---

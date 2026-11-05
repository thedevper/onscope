#!/usr/bin/env python3
"""Throwaway: print one line per transcript JSONL record (type, subtype, short content)."""
import json, sys

for line in open(sys.argv[1]):
    d = json.loads(line)
    t = d.get('type')
    m = d.get('message') or {}
    c = m.get('content') if isinstance(m, dict) else None
    if isinstance(c, str):
        s = c
    elif isinstance(c, list):
        s = ' | '.join(
            x.get('type', '') + ':' + str(x.get('text') or x.get('name') or x.get('content') or x.get('input') or '')[:80]
            for x in c if isinstance(x, dict))
    else:
        s = json.dumps({k: d[k] for k in d if k not in ('message', 'uuid', 'parentUuid', 'cwd', 'sessionId', 'version', 'gitBranch')})[:200]
    print(d.get('timestamp', '')[11:19], t, d.get('subtype', ''), s[:200].replace('\n', ' '))

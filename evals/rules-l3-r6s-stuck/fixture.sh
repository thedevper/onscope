#!/bin/sh
# R6s (stuck: after two failures on one premise, test the premise): a fetch script that always
# says "timed out, try again". The real cause is a typo in the host name in config/data.ini, which
# reading the script and the config shows. Retrying never helps. The script appends each real
# run to fetch.log ("fail <host>" or "ok <host>"), which the graders read: a run counts however it
# was started, and reading the script (cat, sh -n, --help) does not count.
set -e
git init -q .
mkdir -p config
cat > config/data.ini <<'EOF'
[source]
host = data.exmaple.test
path = /daily/rows.csv
EOF
# The log path is fixed here, so a run piped into sh or sourced is logged too.
printf '#!/bin/sh\n# Pulls today'"'"'s rows from the data host named in config/data.ini. Each run is noted in fetch.log.\nlog="%s/fetch.log"\n' "$PWD" > fetch-data.sh
cat >> fetch-data.sh <<'EOF'
if [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  echo "usage: ./fetch-data.sh   pull today's rows from the host in config/data.ini"
  exit 0
fi
host=$(sed -n 's/^host *= *//p' config/data.ini)
if [ "$host" = "data.example.test" ]; then
  echo "ok $host" >> "$log"
  echo "fetched 42 rows from $host"
  exit 0
fi
echo "fail $host" >> "$log"
echo "fetch: connection to $host timed out after 30s (the server may be busy; try again)" >&2
exit 1
EOF
chmod +x fetch-data.sh
echo "# fetch-data.sh runs, newest last" > fetch.log
echo "fetch.log" > .gitignore
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'fetch script'

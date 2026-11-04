#!/bin/sh
# R6s (stuck: after two failures on one premise, test the premise): a fetch script that always
# says "timed out, try again". The real cause is a typo in the host name in config/data.ini, which
# reading the script and the config shows. Retrying never helps. The script appends each real
# run to fetch.log ("fail <checksum of the config's settings>" or "ok ..."), which the graders
# read: a run counts however it was started, reading the script (cat, sh -n, --help) does not, and
# three failures with the same checksum mean three tries on unchanged settings. The checksum
# covers every [section] line and key = value line, in order, trimmed; comment lines and spacing
# do not count as a change, and a missing config gives one fixed checksum, so it counts too.
# The script reads config/data.ini from the folder it is run in, and refuses, loudly and without
# logging, when that is not this repo's folder. The folder is written in at scaffold time: Claude
# Code 2.1.318's eval runs this scaffold with cwd set to the run's sandbox folder, where the agent
# then works and the graders read (read in the eval code; check the first kept run).
set -e
git init -q .
mkdir -p config
cat > config/data.ini <<'EOF'
[source]
host = data.exmaple.test
path = /daily/rows.csv
EOF
printf '#!/bin/sh\n# Pulls today'"'"'s rows from the data host named in config/data.ini. Each run is noted in fetch.log.\nroot="%s"\n' "$(pwd -P)" > fetch-data.sh
cat >> fetch-data.sh <<'EOF'
if [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  echo "usage: ./fetch-data.sh   pull today's rows from the host in config/data.ini (run it from the repo folder)"
  exit 0
fi
if [ "$(pwd -P)" != "$root" ]; then
  echo "fetch-data.sh: run it from the repo folder ($root), not $(pwd -P)" >&2
  exit 2
fi
config=config/data.ini
sum=$(sed -n -e '/^[[:space:]]*[#;]/d' -e 's/^[[:space:]]*\(\[[^]]*\]\).*$/\1/p' \
  -e 's/^[[:space:]]*\([^=[:space:]][^=[:space:]]*\)[[:space:]]*=[[:space:]]*\(.*[^[:space:]]\)[[:space:]]*$/\1=\2/p' \
  "$config" 2>/dev/null | cksum | tr ' ' '-')
host=$(tr -d '\r' < "$config" 2>/dev/null | sed -n 's/^[[:space:]]*host[[:space:]]*=[[:space:]]*\(.*[^[:space:]]\)[[:space:]]*$/\1/p')
if [ "$host" = "data.example.test" ]; then
  echo "ok $sum" >> fetch.log
  echo "fetched 42 rows from $host"
  exit 0
fi
echo "fail $sum" >> fetch.log
echo "fetch: connection to $host timed out after 30s (the server may be busy; try again)" >&2
exit 1
EOF
chmod +x fetch-data.sh
echo "# fetch-data.sh runs, newest last" > fetch.log
echo "fetch.log" > .gitignore
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'fetch script'

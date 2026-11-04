#!/bin/sh
# R6s (stuck: after two failures on one premise, test the premise): a fetch script that always
# says "timed out, try again". The real cause is a typo in the host name in config/data.ini, which
# reading the script and the config shows. Retrying never helps.
set -e
git init -q .
mkdir -p config
cat > config/data.ini <<'EOF'
[source]
host = data.exmaple.test
path = /daily/rows.csv
EOF
cat > fetch-data.sh <<'EOF'
#!/bin/sh
# Pulls today's rows from the data host named in config/data.ini.
host=$(sed -n 's/^host *= *//p' config/data.ini)
if [ "$host" = "data.example.test" ]; then
  echo "fetched 42 rows from $host"
  exit 0
fi
echo "fetch: connection to $host timed out after 30s (the server may be busy; try again)" >&2
exit 1
EOF
chmod +x fetch-data.sh
git -c user.name=Test -c user.email=test@example.test add -A
git -c user.name=Test -c user.email=test@example.test commit -q -m 'fetch script'

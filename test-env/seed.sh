#!/bin/bash
# Builds ~/demo: a small project in a few languages, as a git repository
# with some work in progress, so every Asciide feature has something to show.
set -e
cd ~
git config --global user.name "Test User"
git config --global user.email "tester@asciide.test"
git config --global init.defaultBranch main

mkdir -p demo/src demo/scripts demo/config demo/notes demo/web
cd demo

cat > README.md <<'EOF'
# Demo shop

A pretend project to try Asciide on. Nothing here runs for real.

- `src/` - the API (JavaScript) and a report job (Python)
- `scripts/` - deploy helpers
- `config/` - settings
- `notes/` - todo list

Try: Alt+F and search for "TODO", Alt+G to see what changed.
EOF

cat > src/server.js <<'EOF'
import http from 'node:http';
import { listOrders, findOrder } from './orders.js';

const PORT = Number(process.env.PORT || 8080);

// Tiny JSON API: GET /orders and GET /orders/:id
const server = http.createServer(async (req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.url === '/orders') return send(200, await listOrders());
  const m = /^\/orders\/(\d+)$/.exec(req.url);
  if (m) {
    const order = await findOrder(Number(m[1]));
    return order ? send(200, order) : send(404, { error: 'not found' });
  }
  send(404, { error: 'no such route' });
});

server.listen(PORT, () => console.log(`listening on ${PORT}`));
EOF

cat > src/orders.js <<'EOF'
const ORDERS = [
  { id: 1, customer: 'Ada', total: 42.5, status: 'shipped' },
  { id: 2, customer: 'Linus', total: 17.0, status: 'pending' },
  { id: 3, customer: 'Grace', total: 99.99, status: 'pending' },
];

export async function listOrders() {
  return ORDERS;
}

export async function findOrder(id) {
  // TODO: read from a real database
  return ORDERS.find((o) => o.id === id) ?? null;
}
EOF

cat > src/report.py <<'EOF'
"""Nightly sales report."""
import json
from datetime import date


def summarize(orders):
    total = sum(o["total"] for o in orders)
    pending = [o for o in orders if o["status"] == "pending"]
    return {"day": date.today().isoformat(), "total": round(total, 2), "pending": len(pending)}


if __name__ == "__main__":
    # TODO: fetch orders from the API instead of this sample
    sample = [{"total": 42.5, "status": "shipped"}, {"total": 17.0, "status": "pending"}]
    print(json.dumps(summarize(sample), indent=2))
EOF

cat > scripts/deploy.sh <<'EOF'
#!/bin/bash
# Copy the build to the server and restart it.
set -euo pipefail
TARGET="${1:-staging}"
echo "deploying to $TARGET"
for step in build upload restart; do
  echo " - $step"
  sleep 0.2
done
echo "done"
EOF
chmod +x scripts/deploy.sh

cat > config/settings.yaml <<'EOF'
# Shop settings
port: 8080
currency: EUR
features:
  discounts: true
  gift_cards: false
EOF

cat > notes/todo.md <<'EOF'
# Todo

- [ ] TODO: real database for orders
- [ ] report job: send the summary by mail
- [x] JSON API for orders
EOF

cat > web/index.html <<'EOF'
<!doctype html>
<html>
  <head><title>Demo shop</title></head>
  <body>
    <h1>Orders</h1>
    <!-- filled in by the API -->
    <ul id="orders"></ul>
  </body>
</html>
EOF

git init -q
git add -A
git commit -q -m "Demo shop: API, report job, deploy script"

# Work in progress: one staged change, one unstaged change, one new file.
sed -i 's/currency: EUR/currency: SEK/' config/settings.yaml
git add config/settings.yaml
sed -i "s/status: 'pending' },\$/status: 'pending', note: 'gift wrap' },/" src/orders.js
sed -i 's/listening on/shop API listening on/' src/server.js
cat > src/discounts.js <<'EOF'
// Percentage discounts by code. TODO: expire old codes.
const CODES = { WELCOME10: 10, LOYAL20: 20 };

export function applyDiscount(total, code) {
  const pct = CODES[code] ?? 0;
  return Math.round(total * (100 - pct)) / 100;
}
EOF

# Some shell history so the first terminal has something to scroll back to.
cat >> ~/.bashrc <<'EOF'
alias ll='ls -la'
EOF

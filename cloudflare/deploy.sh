#!/usr/bin/env bash
# Publica o ATLAS.ERP na Cloudflare (Worker atlas-erp). Precisa de CLOUDFLARE_API_TOKEN.
# Os estáticos vão para o KV ASSETS_KV (upload-assets.py) e o entry.mjs os serve.
set -euo pipefail
cd "$(dirname "$0")/.."
ACC=9a620a69383a678ee6083d70a3429cb3
KV=80a35419fb934b518d6b5c423ce38d83
export AUTH_PROVIDER=supabase NEXT_TELEMETRY_DISABLED=1
export NEXT_PUBLIC_SUPABASE_URL=https://bshvfsxapwwfntowdxyr.supabase.co
export NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_Z6XYD-S93vEK0uih9TUzPw_RB5zDDKM
node scripts/copy-landing-manuals.mjs
npx opennextjs-cloudflare build
python3 cloudflare/upload-assets.py "$ACC" "$KV"
CLOUDFLARE_ACCOUNT_ID=$ACC npx wrangler deploy

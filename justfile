# Serve local game-assets/ for `GAME_ASSETS_SOURCE=local npm run dev`
serve-assets port="8015":
    miniserve game-assets \
      -i 127.0.0.1 \
      -p {{port}} \
      --header "Access-Control-Allow-Origin: *" \
      --header "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges"

# Program 1 (db-data, Python): fetch latest datamining-cn CSVs and rebuild data/
update-data *args:
    python3 -m scripts.db_data fetch {{args}}

# Program 2 (db-assets, Rust): extract/migrate/verify game-assets/ from data/ + local SqPack
db-assets *args:
    cargo run --release --locked -p db-assets -- {{args}}

# Verify game-assets/manifest.json, CoW B+Tree index/, and blobs/
verify-assets *args:
    cargo run --release --locked -p db-assets -- verify {{args}}

# Prepare the database shards and editorial fragments for Astro
prepare:
    npm run site:prepare

dev:
    npm run dev

build:
    npm run build:sites

# Sync game-assets/{blobs,index,icons,portraits,orchestrion,manifest.json} to Volcengine TOS
sync-tos *args:
    cargo run --release --locked -p sync-tos -- {{args}}

# Run the renderer diagnostic -> GitHub Issue relay service (pass --dry-run for local testing)
issue-reporter *args:
    cargo run --release --locked -p issue-reporter -- {{args}}

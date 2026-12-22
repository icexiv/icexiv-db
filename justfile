# Serve local cdn/ mirror for `GAME_ASSETS_SOURCE=local bun run dev`
serve-cdn port="8015":
    miniserve cdn \
      -i 127.0.0.1 \
      -p {{port}} \
      --header "Access-Control-Allow-Origin: *" \
      --header "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges"

# Program 1 (db-data, Python): fetch latest datamining-cn CSVs and rebuild cdn/data/
update-data *args:
    python3 -m scripts.db_data fetch {{args}}

# Publish cdn/data/* to Volcengine TOS /data/*
publish-data *args:
    python3 scripts/publish_data.py {{args}}

# Sync latest /data/* from CDN into local cdn/data/
fetch-data *args:
    python3 scripts/fetch_data.py --sync {{args}}

# Program 2 (db-assets, Rust): extract/migrate/verify cdn/assets/ from cdn/data/ + local SqPack
db-assets *args:
    cargo run --release --locked -p db-assets -- {{args}}

# Export emote _emotes/*.json manifests from SQLite with the renderer tool
export-actions game renderer="../icexiv-renderer" *args:
    python3 scripts/export_action_assets.py {{game}} --renderer {{renderer}} {{args}}

# Merge exported emote manifests and their SqPack dependencies into cdn/assets/
import-actions game *args:
    cargo run --release --locked -p db-assets -- import-actions --game {{game}} --manifests sources/emotes --prefix _emotes {{args}}

# Verify cdn/assets/manifest.json, CoW B+Tree index/, and blobs/
verify-assets *args:
    cargo run --release --locked -p db-assets -- verify {{args}}

# Prepare the database shards and editorial fragments for Astro
prepare:
    bun run site:prepare

dev:
    bun run dev

build:
    bun run build:domestic

start:
    bun run start

# Sync cdn/assets/{blobs,index,icons,portraits,orchestrion,manifest.json} to Volcengine TOS /assets/*
sync-tos *args:
    cargo run --release --locked -p sync-tos -- {{args}}

# Run the renderer diagnostic -> GitHub Issue relay service (pass --dry-run for local testing)
issue-reporter *args:
    cargo run --release --locked -p issue-reporter -- {{args}}

"""Prepare the build-time projections and public browser shards from the data snapshot."""

import argparse
from pathlib import Path

if __package__:
    from . import export_loader as _loader
    from . import prepare as _prepare
else:
    import export_loader as _loader
    import prepare as _prepare

ROOT = _loader.ROOT
PLACEHOLDER = _loader.PLACEHOLDER
write_json = _loader.write_json
sha256 = _loader.sha256
parse_items = _loader.parse_items
catalog_pages = _loader.catalog_pages
category_name = _loader.category_name


def load_data(directory):
    return _loader.load_data(directory, root=ROOT)


def catalog_metadata(manifest, digest, count):
    return _loader.catalog_metadata(manifest, digest, count, root=ROOT)


def prepared_quests():
    return _loader.prepared_quests(root=ROOT)


def prepared_catalog():
    return _loader.prepared_catalog(root=ROOT)


def prepare(input_path=None):
    return _prepare.prepare(input_path or (ROOT / "cdn/data"), root=ROOT, emit_json=write_json)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["prepare"])
    parser.add_argument("--input", type=Path, default=ROOT / "cdn/data")
    args = parser.parse_args()
    prepare(args.input)


if __name__ == "__main__":
    main()

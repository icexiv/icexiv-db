"""CLI entry point: ``python3 -m scripts.db_data build|fetch``."""

from __future__ import annotations

import argparse
from pathlib import Path

from .builder import DEFAULT_BRANCH, DEFAULT_REPO, ROOT, build, fetch


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="python3 -m scripts.db_data",
        description="Build pure tabular facts in data/ solely from datamining-cn CSVs.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Build cdn/data/ from a local datamining-cn CSV directory")
    p_build.add_argument("csv_dir", type=Path)
    p_build.add_argument("--output", type=Path, default=ROOT / "cdn/data")
    p_build.add_argument("--commit", default="")
    p_build.add_argument("--game-version")

    p_fetch = sub.add_parser("fetch", help="Download datamining-cn CSVs and build cdn/data/")
    p_fetch.add_argument("--repo", default=DEFAULT_REPO)
    p_fetch.add_argument("--branch", default=DEFAULT_BRANCH)
    p_fetch.add_argument("--commit", default="")
    p_fetch.add_argument("--output", type=Path, default=ROOT / "cdn/data")
    p_fetch.add_argument("--game-version")

    args = parser.parse_args(argv)
    if args.command == "build":
        build(args.csv_dir, args.output, commit=args.commit, game_version=args.game_version)
    else:
        fetch(args.output, repo=args.repo, branch=args.branch, commit=args.commit, game_version=args.game_version)


if __name__ == "__main__":
    main()

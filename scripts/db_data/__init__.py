"""Program 1 (db-data): Build pure tabular facts in ``data/`` solely from datamining-cn CSVs."""

from .builder import DEFAULT_BRANCH, DEFAULT_REPO, SCHEMA_VERSION, build, fetch

__all__ = ["DEFAULT_BRANCH", "DEFAULT_REPO", "SCHEMA_VERSION", "build", "fetch"]

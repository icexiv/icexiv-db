"""Minimal Volcengine TOS client shared by local publishing tools.

Uses the native TOS endpoint and TOS4-HMAC-SHA256 signing.  The S3-compatible
endpoint used by ``sync-tos`` does not accept TOS4 CopyObject requests.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import time
from typing import Iterable
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlencode, urlsplit
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET


@dataclass(frozen=True)
class RemoteObject:
    key: str
    etag: str
    size: int


@dataclass(frozen=True)
class HeadObject:
    key: str
    etag: str
    size: int
    content_type: str
    cache_control: str
    content_encoding: str | None


@dataclass(frozen=True)
class ObjectMeta:
    content_type: str
    cache_control: str
    content_encoding: str | None = None


def normalize_prefix(value: str) -> str:
    value = value.strip().strip("/")
    if not value:
        return ""
    if value.startswith(".") or any(part in {"", ".", ".."} for part in value.split("/")):
        raise ValueError(f"Invalid prefix: {value!r}")
    return value


def join_prefix(prefix: str, key: str) -> str:
    return f"{prefix}/{key}" if prefix else key


def load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.match(r"(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)", line)
        if not match:
            continue
        key, value = match.groups()
        if key in os.environ:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ[key] = value


def hmac_sha256(key: bytes, value: str) -> bytes:
    return hmac.new(key, value.encode("utf-8"), hashlib.sha256).digest()


class TosClient:
    def __init__(self, bucket: str, region: str, access_key: str, secret_key: str, endpoint: str | None = None):
        self.bucket = bucket
        self.region = region
        self.access_key = access_key
        self.secret_key = secret_key
        raw_endpoint = (endpoint or f"tos-{region}.volces.com").strip()
        if "://" not in raw_endpoint:
            raw_endpoint = f"https://{raw_endpoint}"
        parsed = urlsplit(raw_endpoint)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.path not in {"", "/"}:
            raise ValueError("TOS endpoint must be an HTTP(S) origin")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("TOS endpoint must not contain credentials, query, or fragment")
        host = parsed.hostname
        if not host.startswith(f"{bucket}."):
            host = f"{bucket}.{host}"
        if parsed.port:
            host = f"{host}:{parsed.port}"
        self.base = f"{parsed.scheme}://{host}"

    @classmethod
    def from_env(cls) -> "TosClient":
        def value(name: str, fallback: str) -> str:
            return os.environ.get(name, "").strip() or os.environ.get(fallback, "").strip()

        bucket = value("TOS_BUCKET", "TOS_BUCKET")
        region = value("TOS_REGION", "TOS_REGION")
        access_key = value("TOS_ACCESS_KEY", "AWS_ACCESS_KEY_ID")
        secret_key = value("TOS_SECRET_KEY", "AWS_SECRET_ACCESS_KEY")
        missing = [name for name, item in (
            ("TOS_BUCKET", bucket), ("TOS_REGION", region),
            ("TOS_ACCESS_KEY", access_key), ("TOS_SECRET_KEY", secret_key),
        ) if not item]
        if missing:
            raise ValueError("Missing required environment variables: " + ", ".join(missing))
        return cls(bucket, region, access_key, secret_key, os.environ.get("TOS_ENDPOINT"))

    def _url(self, key: str = "", query: list[tuple[str, str]] | None = None) -> str:
        url = self.base
        if key:
            url += "/" + quote(key, safe="/")
        if query:
            url += "?" + urlencode(sorted(query), quote_via=quote)
        return url

    def _signed_headers(self, method: str, url: str, extra: dict[str, str]) -> dict[str, str]:
        parsed = urlsplit(url)
        timestamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        date = timestamp[:8]
        headers = {
            "host": parsed.netloc,
            "x-tos-content-sha256": "UNSIGNED-PAYLOAD",
            "x-tos-date": timestamp,
        }
        headers.update({key.lower(): " ".join(value.split()) for key, value in extra.items()})
        signed = sorted(
            (key, value) for key, value in headers.items()
            if key == "host" or key == "content-type" or key.startswith("x-tos-")
        )
        canonical_headers = "".join(f"{key}:{value}\n" for key, value in signed)
        signed_headers = ";".join(key for key, _ in signed)
        canonical_path = quote(unquote(parsed.path or "/"), safe="/~")
        canonical_request = "\n".join([
            method.upper(),
            canonical_path,
            parsed.query,
            canonical_headers,
            signed_headers,
            "UNSIGNED-PAYLOAD",
        ])
        scope = f"{date}/{self.region}/tos/request"
        string_to_sign = "\n".join([
            "TOS4-HMAC-SHA256",
            timestamp,
            scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ])
        key = hmac_sha256(self.secret_key.encode("utf-8"), date)
        key = hmac_sha256(key, self.region)
        key = hmac_sha256(key, "tos")
        key = hmac_sha256(key, "request")
        signature = hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
        headers["authorization"] = (
            f"TOS4-HMAC-SHA256 Credential={self.access_key}/{scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        )
        return headers

    def _request(self, method: str, url: str, headers: dict[str, str], data: bytes | None = None) -> tuple[bytes, dict[str, str]]:
        for attempt in range(1, 4):
            request = Request(url, method=method, headers=headers, data=data)
            try:
                with urlopen(request, timeout=60) as response:
                    return response.read(), {key.lower(): value for key, value in response.headers.items()}
            except HTTPError as error:
                body = error.read(1000).decode("utf-8", errors="replace")
                retry = error.code == 429 or error.code >= 500
                if retry and attempt < 3:
                    time.sleep(0.5 * (2 ** (attempt - 1)))
                    continue
                raise RuntimeError(
                    f"TOS {method} {urlsplit(url).path} failed ({error.code}): {body}"
                ) from error
            except URLError as error:
                if attempt < 3:
                    time.sleep(0.5 * (2 ** (attempt - 1)))
                    continue
                raise RuntimeError(
                    f"TOS {method} {urlsplit(url).path} failed: {error.reason}"
                ) from error
        raise RuntimeError(f"TOS {method} {urlsplit(url).path} failed after retries")

    @staticmethod
    def _parse_list(body: bytes) -> tuple[list[dict], bool, str | None]:
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            root = ET.fromstring(body)
            contents = []
            for node in root.iter():
                if node.tag.rsplit("}", 1)[-1] != "Contents":
                    continue
                contents.append({child.tag.rsplit("}", 1)[-1]: (child.text or "") for child in node})
            truncated = any(
                node.tag.rsplit("}", 1)[-1] == "IsTruncated"
                and (node.text or "").lower() == "true"
                for node in root.iter()
            )
            token_node = next((node for node in root.iter() if node.tag.rsplit("}", 1)[-1] == "NextContinuationToken"), None)
            return contents, truncated, token_node.text if token_node is not None else None
        return payload.get("Contents", []), payload.get("IsTruncated", False), payload.get("NextContinuationToken")

    def list_objects(self, prefix: str) -> list[RemoteObject]:
        objects: list[RemoteObject] = []
        token: str | None = None
        while True:
            query = [("list-type", "2"), ("max-keys", "1000"), ("prefix", prefix)]
            if token:
                query.append(("continuation-token", token))
            url = self._url(query=query)
            body, _ = self._request("GET", url, self._signed_headers("GET", url, {}))
            contents, truncated, token = self._parse_list(body)
            for values in contents:
                objects.append(RemoteObject(
                    key=values["Key"],
                    etag=values.get("ETag", "").strip('"'),
                    size=int(values["Size"]),
                ))
            if not truncated:
                return objects
            if not token:
                raise RuntimeError("Truncated TOS listing missing continuation token")

    def head_object(self, key: str) -> HeadObject | None:
        url = self._url(key)
        try:
            _, headers = self._request("HEAD", url, self._signed_headers("HEAD", url, {}))
        except RuntimeError as error:
            if "(404)" in str(error):
                return None
            raise
        return HeadObject(
            key=key,
            etag=headers.get("etag", "").strip('"'),
            size=int(headers.get("content-length", "0")),
            content_type=headers.get("content-type", ""),
            cache_control=headers.get("cache-control", ""),
            content_encoding=headers.get("content-encoding"),
        )

    def put_object(self, key: str, data: bytes, meta: ObjectMeta) -> HeadObject:
        url = self._url(key)
        extra = {
            "x-tos-acl": "private",
            "content-type": meta.content_type,
            "cache-control": meta.cache_control,
        }
        if meta.content_encoding:
            extra["content-encoding"] = meta.content_encoding
        self._request("PUT", url, self._signed_headers("PUT", url, extra), data)
        head = self.head_object(key)
        if head is None:
            raise RuntimeError(f"TOS PUT succeeded but HEAD failed for {key}")
        return head

    def copy_object(self, source: str, destination: str, meta: ObjectMeta) -> str:
        url = self._url(destination)
        extra = {
            "x-tos-copy-source": quote(self.bucket + "/" + source, safe="/"),
            "x-tos-metadata-directive": "REPLACE",
            "x-tos-acl": "private",
            "content-type": meta.content_type,
            "cache-control": meta.cache_control,
        }
        if meta.content_encoding:
            extra["content-encoding"] = meta.content_encoding
        body, _ = self._request("PUT", url, self._signed_headers("PUT", url, extra))
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            root = ET.fromstring(body)
            etag_node = next((node for node in root.iter() if node.tag.rsplit("}", 1)[-1] == "ETag"), None)
            etag = etag_node.text if etag_node is not None else None
        else:
            etag = payload.get("ETag")
        if not etag:
            raise RuntimeError(f"CopyObject response missing ETag for {destination}")
        return etag.strip('"')

    def delete_object(self, key: str) -> None:
        url = self._url(key)
        self._request("DELETE", url, self._signed_headers("DELETE", url, {}))

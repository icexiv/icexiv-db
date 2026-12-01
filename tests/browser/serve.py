"""Serve the exact artifact at its deployment prefix (no SPA fallback)."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import sys
from urllib.parse import urlsplit

directory, port, prefix = sys.argv[1:]


class StaticSite(SimpleHTTPRequestHandler):
    def send_head(self):
        if not urlsplit(self.path).path.startswith(prefix):
            self.send_error(404)
            return None
        self.path = "/" + self.path[len(prefix):]
        return super().send_head()

    def log_message(self, *_):
        pass


ThreadingHTTPServer(("127.0.0.1", int(port)), partial(StaticSite, directory=directory)).serve_forever()

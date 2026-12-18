"""Command line: `itadaki serve`, `itadaki import <file.json>`."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from itadaki import __version__


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="itadaki")
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    serve = sub.add_parser("serve", help="run the web server")
    serve.add_argument("--host", default="0.0.0.0")  # noqa: S104 - in a container, behind the reverse proxy
    serve.add_argument("--port", type=int, default=8000)
    imp = sub.add_parser("import", help="import a JSON dataset (recipes, components, ideas, configuration)")
    imp.add_argument("file", type=Path)
    args = parser.parse_args(argv)

    from itadaki.app import setup_logging
    from itadaki.config import get_settings

    setup_logging()
    settings = get_settings()
    if args.cmd == "serve":
        import uvicorn

        from itadaki.app import create_app

        uvicorn.run(
            create_app(settings),
            host=args.host,
            port=args.port,
            proxy_headers=True,
            forwarded_allow_ips="*",
            log_config=None,
        )
        return 0
    from itadaki.app import check_data_dir
    from itadaki.db import Database, migrate
    from itadaki.services import import_dataset

    check_data_dir(settings.data_dir)
    db = Database(settings.db_path)
    migrate(db.engine)
    data = json.loads(args.file.read_text(encoding="utf-8"))
    with db.sessions.begin() as s:
        counts = import_dataset(s, data)
    print(json.dumps(counts))
    return 0


if __name__ == "__main__":
    sys.exit(main())

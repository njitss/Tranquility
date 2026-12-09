from __future__ import annotations

import argparse
import os

import uvicorn

from tranquility_inference.app import create_app
from tranquility_inference.config import WorkerConfig


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Tranquility Local Inference Worker")
    parser.add_argument("--host", default=os.environ.get("TRANQUILITY_WORKER_HOST", "127.0.0.1"))
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("TRANQUILITY_WORKER_PORT", "8765")),
    )
    parser.add_argument(
        "--mock-mode",
        action="store_true",
        default=os.environ.get("TRANQUILITY_MOCK_MODE", "0") == "1",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    config = WorkerConfig.from_env(
        host=args.host,
        port=args.port,
        mock_mode=args.mock_mode,
    )
    app = create_app(config)
    uvicorn.run(app, host=config.host, port=config.port, log_level="warning")


if __name__ == "__main__":
    main()

"""Manual smoke test for the /v1/tts streaming contract against a mock worker.

Start a worker first:

    TRANQUILITY_WORKER_TOKEN=dev-token TRANQUILITY_MOCK_MODE=1 \
        uv run python -m tranquility_inference --port 8799

Then run:

    uv run python scripts/smoke_tts.py --token dev-token

The mock worker emits silence, so this checks protocol behaviour only: sentence
metadata paired with one binary f32le frame, and the ack window stalling a
consumer that never acknowledges.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os

import httpx
import websockets

AUDIO_META = {"sample_rate": 24000, "channels": 1, "sample_format": "f32le"}
STALL_SENTENCES = 2


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--base-url",
        default=os.environ.get("TRANQUILITY_WORKER_URL", "http://127.0.0.1:8799"),
    )
    parser.add_argument("--token", default=os.environ.get("TRANQUILITY_WORKER_TOKEN", ""))
    parser.add_argument("--text", default="One. Two. Three. Four.")
    return parser.parse_args()


async def load_mock_tts(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/v1/models/load",
        json={
            "kind": "tts",
            "provider_id": "mock-tts",
            "model_id": "mock-tts-light",
            "config": {},
        },
    )
    response.raise_for_status()
    print(f"load mock tts        -> {response.json()['state']}")


async def stream(
    base_url: str,
    headers: dict[str, str],
    text: str,
    *,
    audio: bool,
    acknowledge: bool,
) -> tuple[list[str], list[int]]:
    url = f"{base_url.replace('http', 'ws')}/v1/tts/stream?audio={'true' if audio else 'false'}"
    seen: list[str] = []
    announced: list[int] = []
    async with (
        websockets.connect(url, additional_headers=headers) as socket,
        httpx.AsyncClient(base_url=base_url, headers=headers) as client,
    ):
        response = await client.post("/v1/tts/speak", json={"text": text})
        response.raise_for_status()
        session_id = response.json()["session_id"]

        while True:
            try:
                message = await asyncio.wait_for(socket.recv(), timeout=2.0)
            except TimeoutError:
                seen.append("stalled")
                return seen, announced

            if isinstance(message, bytes):
                seen.append(f"binary:{len(message)}")
                continue

            event = json.loads(message)
            if event.get("session_id") != session_id:
                continue

            kind = event["type"]
            seen.append(kind)
            if kind == "sentence":
                if audio:
                    for key, value in AUDIO_META.items():
                        assert event[key] == value, f"sentence {key}={event[key]!r}"
                    announced.append(event["byte_length"])
                if acknowledge:
                    await socket.send(
                        json.dumps(
                            {
                                "type": "ack",
                                "session_id": session_id,
                                "sentence_index": event["sentence_index"],
                            }
                        )
                    )
            if kind in {"completed", "cancelled", "error"}:
                return seen, announced


async def main() -> None:
    args = parse_args()
    if not args.token:
        raise SystemExit("An auth token is required: pass --token or set TRANQUILITY_WORKER_TOKEN.")

    headers = {"Authorization": f"Bearer {args.token}"}
    async with httpx.AsyncClient(base_url=args.base_url, headers=headers, timeout=5.0) as client:
        health = (await client.get("/health")).json()
        print(f"health               -> {health['status']} (mock_mode={health['mock_mode']})")
        if not health["mock_mode"]:
            raise SystemExit(
                "This smoke test targets the mock provider; set TRANQUILITY_MOCK_MODE=1."
            )
        await load_mock_tts(client)

    acked, announced = await stream(args.base_url, headers, args.text, audio=True, acknowledge=True)
    print(f"audio frames         -> {acked}")
    assert acked[0] == "started", acked
    assert acked[-1] == "completed", acked
    sizes = [int(item.split(":")[1]) for item in acked if item.startswith("binary:")]
    assert sizes == announced, f"byte_length {announced} != frames {sizes}"

    unacked, _ = await stream(args.base_url, headers, args.text, audio=False, acknowledge=False)
    print(f"unacked stream       -> {unacked}")
    sentences = [item for item in unacked if item == "sentence"]
    assert unacked[-1] == "stalled", unacked
    assert len(sentences) == STALL_SENTENCES, unacked

    print("smoke test passed")


if __name__ == "__main__":
    asyncio.run(main())

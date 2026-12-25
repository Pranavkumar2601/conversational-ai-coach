from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from coach_modes import COACH_MODES

import os
import asyncio

app = FastAPI(title= "Talk To Me")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:4200", "http://127.0.0.1:4200"],
    allow_methods=["GET"],
)


# health check API
@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}

#Coach-modes
@app.get("/coach-modes")
def list_coach_modes():
    return[
        {"id": mode_id, "label":mode["label"]}
        for mode_id, mode in COACH_MODES.items()
    ]   

@app.websocket("/ws/practice")
async def pratice_socket(websocket: WebSocket) -> None:
    await websocket.accept()

    total_bytes = 0 #each recording open a new connections.Each connection therefore gets its own counter starting at zero.

    while True:
            # message = await websocket.receive_text()
            # await websocket.send_text(f"Python received: {message}")
        event = await websocket.receive()

        if event['type'] == 'websocket.disconnect':
            break

        audio = event.get("bytes")
        if audio is not None:
            total_bytes += len(audio)
            await websocket.send_text(f"Python received {len(audio)} audio bytes")
        
        elif event.get("text") == "recording-ended":
            await websocket.send_json({
                "type": "recording-complete",
                "total_bytes": total_bytes,
            })
            await websocket.close()
            break

        elif event.get("text") is not None:
            await websocket.send_text(f"Python received: {event['text']}")


# log the gemini reply to backend
async def receive_gemini_audio(session, websocket: WebSocket) -> None:
    while True:
        reply_bytes = 0

        async for response in session.receive():
            content = response.server_content
            if content and content.interrupted:
                print("Gemini detected an interruption", flush=True)
                await websocket.send_json({"type": "playback-interrupted"})
                continue
            audio = response.data
            if audio:
                await websocket.send_bytes(audio)
                reply_bytes += len(audio)

        if reply_bytes:
            print(f"Gemini reply sent to Angular: {reply_bytes} bytes")
            


@app.websocket("/ws/voice")
async def voice_socket(websocket: WebSocket) -> None:
    mode_id = websocket.query_params.get("mode", "english-partner")
    mode = COACH_MODES.get(mode_id)

    if mode is None:
        await websocket.close(code=1008)
        return
    
    await websocket.accept()
    total_bytes = 0

    async with genai.Client(
        api_key=os.environ["GEMINI_API_KEY"],
        http_options={"api_version": "v1beta"},
    ).aio as client:
        async with client.live.connect(
            model=os.environ["GEMINI_LIVE_MODEL"],
            config={
                "response_modalities": ["AUDIO"],
                "system_instruction": mode["instruction"],
                "realtime_input_config": {
                    "automatic_activity_detection": {
                        "silence_duration_ms": 800,
                    },
                },
            },
        ) as session, asyncio.TaskGroup() as tasks:
            receiver = tasks.create_task(receive_gemini_audio(session,websocket))
            print("Gemini Live connected to practice session")

            while True:
                event = await websocket.receive()

                if event["type"] == "websocket.disconnect":
                    receiver.cancel()
                    return

                pcm = event.get("bytes")
                if pcm is not None:
                    await session.send_realtime_input(
                        audio=types.Blob(
                            data=pcm,
                            mime_type="audio/pcm;rate=16000",
                        )
                    )
                    total_bytes += len(pcm)
                    continue

                if event.get("text") == "recording-ended":
                    await session.send_realtime_input(audio_stream_end=True)
                    await websocket.send_json({
                        "type": "recording-complete",
                        "total_bytes": total_bytes,
                    })
                    await websocket.close()
                    receiver.cancel()
                    return
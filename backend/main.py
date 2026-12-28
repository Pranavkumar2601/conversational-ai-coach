from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Response, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types
from coach_modes import COACH_MODES


# DB
from contextlib import asynccontextmanager, suppress
from pydantic import BaseModel, ConfigDict, Field
from practice_history import initialize_database, save_phrase, list_phrases,delete_phrase
from provider_keys import resolve_api_key
from interview_evaluator import evaluate_answer

import os
import asyncio
from dotenv import load_dotenv
from  pathlib  import Path

# app = FastAPI(title= "Sakha-bakend")
@asynccontextmanager
async def lifespan(app:FastAPI):
    initialize_database()
    yield

load_dotenv(Path(__file__).with_name(".env"))

app = FastAPI(title= "Sakha | Practice, Speak, Grow - backend", lifespan=lifespan)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:4200", "http://127.0.0.1:4200"],
    allow_methods=["GET", "POST", "DELETE"],
)


# health check API
@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}

class PhraseCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    original_phrase: str = Field(min_length=1)
    improved_phrase: str = Field(min_length=1)
    explanation: str = Field(min_length=1)


# db
@app.post("/practice/phrases", status_code =201)
def create_phrase(phrase: PhraseCreate) -> dict[str, int]:
    phrase_id = save_phrase(
        original_phrase=phrase.original_phrase,
        improved_phrase=phrase.improved_phrase,
        explanation=phrase.explanation,

    )
    return{"id":phrase_id}

@app.get("/practice/phrases")
def get_practice_phrases() -> list[dict]:
    return list_phrases()

@app.delete(
    "/practice/phrases/{phrase_id}",
    status_code=204,
    response_class=Response,
    response_model=None,
)
def delete_practice_phrase(phrase_id: int) -> Response:
    if not delete_phrase(phrase_id):
        raise HTTPException(status_code=404, detail="Practice phrase not found")

    return Response(status_code=204)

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


# log the gemini reply to backend with coken usage
async def receive_gemini_audio(session, websocket: WebSocket) -> None:
    completed_tokens = 0

    while True:
        reply_bytes = 0
        latest_turn_total = 0
        interviewer_text =""

        async for response in session.receive():
            usage = response.usage_metadata
            if usage is not None:
                if usage.total_token_count is not None:
                    latest_turn_total = usage.total_token_count

                await websocket.send_json({
                    "type": "usage-update",
                    "input_tokens": usage.prompt_token_count,
                    "output_tokens": usage.response_token_count,
                    "session_tokens": completed_tokens + latest_turn_total,
                })

            content = response.server_content

            if content and content.input_transcription:
                fragment = content.input_transcription.text
                if fragment:
                    await websocket.send_json({
                        'type': "candidate-transcript",
                        "text": fragment,
                    })
            if content and content.output_transcription:
                fragment = content.output_transcription.text
                if fragment:
                    starts_turn = not interviewer_text
                    interviewer_text += fragment
                    await websocket.send_json({
                        "type": "interviewer-transcript",
                        "text": interviewer_text,
                        "startsTurn": starts_turn,
                    })

            if content and content.interrupted:
                print("Gemini detected an interruption", flush=True)
                await websocket.send_json({"type": "playback-interrupted"})
                continue
            audio = response.data
            if audio:
                await websocket.send_bytes(audio)
                reply_bytes += len(audio)

        completed_tokens += latest_turn_total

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
    try:
        setup =  await asyncio.wait_for(websocket.receive_json(), timeout=10)

        if not isinstance(setup, dict) or setup.get('type') != "voice-setup":
            raise ValueError("Invalid setup message")

        ui_key = setup.get("apiKey", "")
        if not isinstance(ui_key, str) or len(ui_key) > 4096:
            raise ValueError("Invalid key field")

        api_key =  resolve_api_key("gemini", ui_key)

    except WebSocketDisconnect:
        return
    except(ValueError,KeyError,TimeoutError):
        await websocket.close(code=1008, reason="Voice setup failed.")
        return
    
    total_bytes = 0

    async with genai.Client(
        api_key= api_key,
        http_options={"api_version": "v1beta"},
    ).aio as client:
        async with client.live.connect(
            model=os.environ["GEMINI_LIVE_MODEL"],
            config=types.LiveConnectConfig(
                response_modalities=[types.Modality.AUDIO],
                system_instruction=mode["instruction"],
                output_audio_transcription=(types.AudioTranscriptionConfig()
                    if mode_id == 'mock-interview' else None),
                input_audio_transcription=(types.AudioTranscriptionConfig()
                    if mode_id == "mock-interview" else None),
                realtime_input_config=types.RealtimeInputConfig(
                    automatic_activity_detection=types.AutomaticActivityDetection(
                        silence_duration_ms=800,
                    ),
                ),
            ),
        ) as session, asyncio.TaskGroup() as tasks:
            await websocket.send_json({"type": "voice-ready"})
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

                    receiver.cancel()
                    with suppress(asyncio.CancelledError):
                        await receiver

                    await websocket.send_json({
                        "type": "recording-complete",
                        "total_bytes": total_bytes,
                    })
                    await websocket.close()
                    return

# mock-interview transcript

class InterviewTurnInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    question: str =Field(min_length=1)
    answer:str = Field(min_length=1)

class InterviewTranscriptInput(BaseModel):
    turns: list[InterviewTurnInput] = Field(min_length=1)


@app.post("/interviews/transcript/check")
def check_interview_transcript(payload: InterviewTranscriptInput):
    return {"received_turns": len(payload.turns)}

@app.post("/interviews/evaluate-answer")
async def evaluate_interview_answer(turn: InterviewTurnInput):
    try:
        api_key = resolve_api_key("gemini")
    except ValueError:
        raise HTTPException(
            status_code=503,
            detail="No Gemini evaluator key is configured.",
        ) from None

    try:
        evaluation = await asyncio.wait_for(
            evaluate_answer(turn.question, turn.answer, api_key),
            timeout=30,
        )
    except TimeoutError:
        raise HTTPException(
            status_code=504,
            detail="Evaluation timed out. Please try again.",
        ) from None
    except ValueError:
        raise HTTPException(
            status_code=502,
            detail="The evaluator could not produce a valid assessment.",
        ) from None

    return {
        **evaluation.model_dump(),
        "scored_count": evaluation.scored_count,
        "average_score": evaluation.average_score,
    }

backend_dir = Path(__file__).resolve().parent
frontend_dir = backend_dir.parent / "frontend" / "dist" / "frontend" / "browser"

if(frontend_dir / "index.html").is_file():
    app.mount("/", StaticFiles(directory=frontend_dir, html=True), name= "frontend")
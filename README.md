# Conversational AI Coach - SAKHA | Practice, Speak, Grow

A voice-first practice app built with Angular, FastAPI, and Gemini Live. Choose a coach, start the microphone, and have a spoken conversation. The English partner helps you practise a phrase and return to your story. The topic mentor explains a subject and adapts when you ask a follow-up.

**Project status:** Phase 1 is in development. Two-way voice, both coaching modes, microphone mute, local recording playback, and interruption handling have been tested during local development. Phase 2 will add mock interviews.

## Try a conversation

| Mode                     | What to say                                                              | What to listen for                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| English practice partner | “Yesterday I didn’t went to the office.”                                 | The coach should identify “didn’t went,” model “didn’t go,” let you retry, and return to the conversation. Say “just chat” to pause corrections. |
| Topic mentor             | “Explain a WebSocket using this voice app.” Then ask, “What stays open?” | The mentor should explain one idea at a time and respond to the specific part you found confusing.                                               |

Select a mode before starting. **Mute** silences your microphone while the call continues. **Stop** ends the session and makes your local microphone recording available for replay. To switch coaches, stop and start a new session. For a spoken recap, say “wrap up” in English practice mode and let the coach finish before pressing Stop.

## Run locally

The commands below use Windows PowerShell. Install Git, Node.js and npm compatible with the Angular version in `frontend/package.json`, and the Python package manager **uv**. Use a browser with microphone permission and headphones for the first call. You also need a Gemini API key from a project with Live model access. [uv installation](https://docs.astral.sh/uv/getting-started/installation/) · [Angular compatibility](https://angular.dev/reference/versions) · [Google AI Studio keys](https://aistudio.google.com/apikey)

### 1. Clone and install

```powershell
git clone https://github.com/Pranavkumar2601/conversational-ai-coach.git
cd conversational-ai-coach
cd backend
uv sync --locked
```

### 2. Configure Gemini

Create **`backend/.env`**, beside `main.py`, with these two entries. Replace the placeholder with your own key. A regular Gemini API key identifies the project; the model name selects the voice model.

```dotenv
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_LIVE_MODEL=gemini-4-live
```

Keep the key on the backend and the real `.env` out of Git. For free-tier practice, verify your project's tier and model quota in AI Studio. Session availability depends on your project. [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

### 3. Start FastAPI — terminal 1

From `backend/`, verify model access, then start the server:

```powershell
uv run --env-file .env python check_gemini_live.py
uv run --env-file .env uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

The first command should print `Gemini Live session opened: gemini-4-live`. The second keeps running. Visit [the health endpoint](http://127.0.0.1:8000/health) for the backend status and [the modes endpoint](http://127.0.0.1:8000/coach-modes) for the available coaches.

### 4. Start Angular — terminal 2

Open a second terminal at the **repository root**:

```powershell
cd frontend
npm ci
npm start
```

Open [localhost:4200](http://localhost:4200), choose a mode, click **Start microphone**, and allow access. Speak, then pause with the mic on to hear the reply. The local setup assumes frontend port 4200 and backend port 8000.

## How a call works

1. **Capture.** Angular acquires the microphone. An AudioWorklet converts samples in a 16 kHz audio context to mono, signed 16-bit little-endian PCM. A 40 ms packet holds 640 samples, or 1,280 bytes. On Stop, the worklet flushes the final partial packet.
2. **Send.** Angular opens one voice WebSocket per session. FastAPI reads the mode ID, loads its instructions, opens a Gemini Live session, and forwards PCM packets as they arrive. The API key stays in Python.
3. **Listen and speak concurrently.** A separate asynchronous receiver in FastAPI streams Gemini’s reply back to Angular. The browser schedules incoming 24 kHz PCM chunks for playback in order. The current pause setting is 800 ms; this controls turn detection, and network and model timing also affect when a reply is heard.
4. **Interrupt.** If the learner speaks over a reply and Gemini signals an interruption, FastAPI sends a control message to Angular. Angular stops active and queued players and resets playback timing for the next reply.
5. **Replay and diagnose.** A separate MediaRecorder captures a playable clip of the user's microphone. During development the app also streams these encoded chunks to a diagnostic WebSocket. In the tested browser the clip format was WebM/Opus. Its byte count differs from raw PCM because it uses a different encoding.

### Backend endpoints

| Endpoint                            | Purpose                                                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /health`                       | Check that FastAPI is reachable.                                                                  |
| `GET /coach-modes`                  | Return mode IDs and labels for the Angular selector.                                              |
| `WS /ws/voice?mode=english-partner` | Stream PCM to Gemini and receive reply audio and control events. Use `topic-mentor` for tutoring. |
| `WS /ws/practice`                   | Development endpoint for text echo and recording byte counts.                                     |

## Where to make changes

| File                                     | Responsibility                                                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `backend/coach_modes.py`                 | Coaching instructions and display labels. Add an entry to `COACH_MODES` with a unique ID, label, and instruction; restart the backend and refresh Angular to see the new mode. |
| `backend/main.py`                        | HTTP routes, WebSockets, Gemini session configuration, turn timing, and interruption forwarding.                                                                               |
| `backend/check_gemini_live.py`           | Standalone model connection check.                                                                                                                                             |
| `frontend/public/pcm-capture.worklet.js` | PCM conversion, packet batching, and final flush.                                                                                                                              |
| `frontend/src/app/audio/microphone.ts`   | Microphone lifecycle, WebSockets, recording, reply playback, and mute.                                                                                                         |
| `frontend/src/app/app.ts` and `app.html` | Mode selection, controls, and session status.                                                                                                                                  |

## Quick verification

- **Voice round trip:** ask a question, wait for the spoken reply, then stop. Compare the PCM bytes Angular sent with the PCM total Python received.
- **Interruption:** ask the mentor to count slowly to twenty. Around three, say “Stop counting. Say only blue.” Listen for the counting to stop and the new answer to begin.
- **Mute:** mute, speak a sentence, unmute, and stop. The muted portion of the local replay should be silent. Byte counters may still increase during silence.

## Troubleshooting

| Symptom                                      | First check                                                                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mode selector is empty                       | Open `/coach-modes` on port 8000. Verify FastAPI is running and the Angular origin is allowed by its CORS configuration.                                            |
| Worklet returns 404                          | Open `http://localhost:4200/pcm-capture.worklet.js`. It should display the JavaScript file from `frontend/public/`.                                                 |
| WebSocket returns 403 during setup           | Compare the requested URL and mode ID with the route and mode registry. Check spelling, port, and trailing slashes.                                                 |
| Model setup reports an unexpected model name | Check the exact `GEMINI_LIVE_MODEL` value and rerun the standalone connection check from `backend/` with `--env-file .env`.                                         |
| Connected but no spoken reply                | Leave the mic on after speaking. Check whether FastAPI received PCM, whether Angular received Gemini reply bytes, and whether the correct audio output is selected. |

## Roadmap

- **Phase 1 — Daily conversation.** Finish the practice UI, opt-in phrase history, provider switching, and recovery for longer sessions. Validate a full hour on the target laptop.
- **Phase 2 — Mock interview coach.** Use the company, job description, and résumé to run a voice interview with adaptive follow-ups, a spoken debrief, and answer retries.
- **Later enhancement.** Explore a speech-to-text, text-model, and text-to-speech pipeline as an additional practice option.

Phase 1 work takes place on `feature/phase-1-voice-practice`. Completed changes merge into `main`; Phase 2 starts from the merged baseline.

## Privacy and local development

Starting a voice session sends microphone audio through the local FastAPI backend to Google. The browser also holds a microphone clip for immediate replay. Use the app on localhost for personal practice; public deployment would require authentication, secure transport, and usage controls. Review the provider's terms before discussing sensitive information. [Gemini API terms](https://ai.google.dev/gemini-api/terms)

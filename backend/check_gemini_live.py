import asyncio
import os

from google import genai
# from dotenv import load_dotenv
# from pathlib import Path



async def check_connection() -> None:
    model = os.environ["GEMINI_LIVE_MODEL"]
    
    

    async with genai.Client(
        api_key=os.environ["GEMINI_API_KEY"],
        http_options={"api_version": "v1beta"},
    ).aio as client:
        async with client.live.connect(
            model=model,
            config={"response_modalities": ["AUDIO"]},
        ):
            print(f"Gemini Live session opened: {model}")


if __name__ == "__main__":
    asyncio.run(check_connection())
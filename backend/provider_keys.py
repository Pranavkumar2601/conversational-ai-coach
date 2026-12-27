# fetching the keys from .env
import os 


KEY_ENV_VARS = {
    "gemini": "GEMINI_API_KEY",
    "openai": "OPENAI_API_KEY",
    "claude": "ANTHROPIC_API_KEY",
    "nvidia": "NVIDIA_API_KEY",
}

def resolve_api_key(provider: str, ui_key:str | None =None) -> str:
    env_var = KEY_ENV_VARS.get(provider)
    if env_var is None:
        raise ValueError ("Unsuportted provider")

    key = (ui_key or " ").strip() or os.getenv(env_var, "").strip()
    if not key:
        raise ValueError(f"Enter a key for  {provider} or set {env_var} in bakend/.env")
    
    return key
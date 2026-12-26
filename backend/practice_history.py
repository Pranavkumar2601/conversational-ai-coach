import sqlite3
from contextlib import closing
from pathlib import Path


DATA_DIR = Path(__file__).resolve().parent / "data"
DATABASE_PATH = DATA_DIR / "practice.sqlite3"


def initialize_database() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    with closing(sqlite3.connect(DATABASE_PATH)) as connection:
        with connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS practice_phrases (
                    id INTEGER PRIMARY KEY,
                    original_phrase TEXT NOT NULL,
                    improved_phrase TEXT NOT NULL,
                    explanation TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            """)


def save_phrase(original_phrase: str, improved_phrase: str, explanation: str) -> int:
    values = (
        original_phrase.strip(),
        improved_phrase.strip(),
        explanation.strip(),
    )

    if not all(values):
        raise ValueError("Provide the original phrase, improved phrase, and explanation.")

    with closing(sqlite3.connect(DATABASE_PATH)) as connection:
        with connection:
            cursor = connection.execute(
                """
                INSERT INTO practice_phrases (
                    original_phrase, improved_phrase, explanation
                )
                VALUES (?, ?, ?)
                """,
                values,
            )
            return cursor.lastrowid


def list_phrases() -> list[dict]:
    with closing(sqlite3.connect(DATABASE_PATH)) as connection:
        connection.row_factory = sqlite3.Row
        rows = connection.execute("""
            SELECT id, original_phrase, improved_phrase, explanation, created_at
            FROM practice_phrases
            ORDER BY id DESC
            LIMIT 20
        """).fetchall()

    return [dict(row) for row in rows]

def delete_phrase(phrase_id: int) -> bool:
    with closing(sqlite3.connect(DATABASE_PATH)) as connection:
        with connection:
            cursor = connection.execute(
                "DELETE FROM practice_phrases WHERE id = ?",
                (phrase_id,),
            )
            return cursor.rowcount == 1

        
if __name__ == "__main__":
    initialize_database()
    print(f"Practice database ready: {DATABASE_PATH}")
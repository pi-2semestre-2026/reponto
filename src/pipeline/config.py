"""Caminhos e decisões fixas do pipeline de ML."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
RAW_DIR = ROOT_DIR / "data" / "raw" / "favorita"
PROCESSED_DIR = ROOT_DIR / "data" / "processed"
REPORTS_DIR = ROOT_DIR / "reports"

TEST_WEEKS = 52
HORIZON = 1
MA_WINDOW = 4

SENSITIVITY_WINDOWS = (1, 8, 13)

SELECTED_SERIES: list[tuple[int, str]] = [
    (44, "GROCERY I"),
    (44, "BEVERAGES"),
    (44, "DAIRY"),
    (44, "BREAD/BAKERY"),
    (54, "GROCERY I"),
    (54, "BEVERAGES"),
    (54, "DAIRY"),
    (54, "BREAD/BAKERY"),
]

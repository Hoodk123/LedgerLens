import os
from pathlib import Path

FIREWORKS_API_KEY: str | None = os.getenv("FIREWORKS_API_KEY")
FIREWORKS_MODEL: str = os.getenv(
	"FIREWORKS_MODEL", "accounts/fireworks/models/glm-5p3-flash"
)
DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./ledgerlens.db")
INVOICE_FILES_DIR: Path = Path(
	os.getenv("INVOICE_FILES_DIR", str(Path(__file__).parent / "invoice_files"))
)
SENTRY_DSN: str | None = os.getenv("SENTRY_DSN")
SENTRY_ENVIRONMENT: str = os.getenv("SENTRY_ENVIRONMENT", "production")
FRONTEND_DIST_DIR: Path = Path(
	os.getenv(
		"FRONTEND_DIST_DIR",
		str(Path(__file__).resolve().parent.parent / "frontend" / "dist"),
	)
)

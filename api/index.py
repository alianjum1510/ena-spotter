"""Vercel entry point: runs the Django API as a Python serverless function.

vercel.json rewrites every /api/* request here. Django still sees the original path
(/api/plan, /api/health …), so backend/config/urls.py routes it as usual. The React app
is built and served by Vercel as static files, so Django only handles the API.
"""

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

from config.wsgi import application  # noqa: E402

app = application

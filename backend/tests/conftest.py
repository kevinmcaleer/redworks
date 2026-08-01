import os

# Settings are required at import time and have no defaults, so they must be
# present before anything imports app.config. Set them here rather than relying
# on a local .env so the suite runs unchanged in CI.
os.environ.setdefault("DATABASE_USER", "test_user")
os.environ.setdefault("DATABASE_PASSWORD", "test_password")
os.environ.setdefault("SECRET_KEY", "test-secret-key")
os.environ.setdefault("APP_ENV", "test")

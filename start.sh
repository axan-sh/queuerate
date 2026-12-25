#!/bin/bash

# Queuerate Startup Script
# Uses PostgreSQL from Homebrew, or the Docker container if Homebrew has no PostgreSQL.
#
# ./start.sh        Runs the app
# ./start.sh --dev  For working on the code: reloads after every change, and serves /docs

cd "$(dirname "$0")" || exit 1

PG_FORMULA="postgresql@15"
DEV=false
[ "$1" = "--dev" ] && DEV=true

fail() {
    echo "❌ $1" >&2
    exit 1
}

port_open() {
    nc -z localhost "$1" 2>/dev/null
}

wait_for_port() { # port, seconds
    for _ in $(seq "$2"); do
        port_open "$1" && return 0
        sleep 1
    done
    return 1
}

echo "🎬 Starting Queuerate..."

[ -f backend/.env ] || fail "backend/.env is missing. See README.md, step 3."
for port in 8000 5173; do
    port_open "$port" && fail "Port $port is already in use. Is the app already running?"
done

# PostgreSQL
if port_open 5432; then
    echo "PostgreSQL is running"
else
    echo "Starting PostgreSQL..."
    if command -v brew >/dev/null && brew list --versions "$PG_FORMULA" >/dev/null 2>&1; then
        brew services start "$PG_FORMULA" || fail "Could not start PostgreSQL."
    elif command -v docker >/dev/null; then
        docker compose up -d postgres || fail "Could not start the PostgreSQL container."
    else
        fail "PostgreSQL is not installed. See README.md, step 4."
    fi
    wait_for_port 5432 30 || fail "PostgreSQL did not start within 30 seconds."
fi

# Dependencies
if [ ! -d backend/venv ]; then
    echo "Creating virtual environment..."
    python3 -m venv backend/venv || fail "Could not create the virtual environment."
fi
echo "Checking backend dependencies..."
backend/venv/bin/python -m pip install -q --disable-pip-version-check -r backend/requirements.txt \
    || fail "Could not install the backend dependencies."

# This file is older than the lock file after an update
if [ ! frontend/node_modules/.package-lock.json -nt frontend/package-lock.json ]; then
    echo "Installing frontend dependencies..."
    # Installs exactly the versions in the lock file
    npm --prefix frontend ci || fail "Could not install the frontend dependencies."
    touch frontend/node_modules/.package-lock.json
fi

if ! $DEV; then
    echo "Building the pages..."
    npm --prefix frontend run build -- --logLevel warn || fail "Could not build the pages."
fi

# Servers
stop() {
    trap - INT TERM EXIT
    echo "Stopping services..."
    kill $BACKEND_PID $FRONTEND_PID 2>/dev/null
    wait
}
trap 'stop; exit 0' INT TERM
trap stop EXIT

if $DEV; then
    (cd backend && ENABLE_DOCS=true exec venv/bin/python -m uvicorn app.main:app --reload --reload-dir app) &
    BACKEND_PID=$!
    (cd frontend && exec node_modules/.bin/vite) &
    FRONTEND_PID=$!
else
    (cd backend && exec venv/bin/python -m uvicorn app.main:app) &
    BACKEND_PID=$!
    (cd frontend && exec node_modules/.bin/vite preview) &
    FRONTEND_PID=$!
fi

wait_for_port 8000 30 || fail "The backend did not start. Check the messages above."
wait_for_port 5173 30 || fail "The frontend did not start. Check the messages above."

echo ""
echo "✅ Queuerate is running!"
echo ""
echo "📱 Frontend: http://localhost:5173"
echo "🔧 Backend: http://localhost:8000"
$DEV && echo "📚 API Docs: http://localhost:8000/docs"
echo ""
echo "Press Ctrl+C to stop (PostgreSQL keeps running)"
echo ""

# Run until Ctrl+C, or until one of the servers stops
while kill -0 $BACKEND_PID 2>/dev/null && kill -0 $FRONTEND_PID 2>/dev/null; do
    sleep 1
done
echo "❌ One of the servers stopped." >&2
exit 1

# Queuerate

A self-hosted dashboard that helps you prioritize and filter videos from the YouTube channels you subscribe to. It runs on your own computer, with your own Google API credentials.

![Dashboard](docs/images/dashboard.jpg)

*The screenshots use made-up demo data.*

## ✨ Features

- **Smart Video Filtering**: Prioritize videos by channel importance and keywords
- **Channel Management**: Configure priorities and keywords for each channel
- **Automatic Sync**: New videos are fetched every 4 hours, or with one click
- **Beautiful UI**: Modern, intuitive interface built with React and Tailwind CSS
- **Tags and Bulk Editing**: Organize hundreds of channels, and find ones to unsubscribe from
- **Phone Access**: Open the dashboard on your phone over Wi-Fi with a QR code
- **Automatic Backups**: Saved every day
- **Multi-User Support**: Each user has their own settings and preferences
- **Google OAuth**: Secure authentication with YouTube API integration

## 🛠️ Tech Stack

- **Backend**: FastAPI (Python 3.11)
- **Frontend**: React + Vite + Tailwind CSS
- **Database**: PostgreSQL 15
- **ORM**: SQLAlchemy 2.0
- **Authentication**: Google OAuth2

## 🚀 Quick Start

### Prerequisites

- PostgreSQL 15 (from [Homebrew](https://brew.sh), or with Docker Compose)
- Python 3.11+ and Node.js 20.19+
- Google Cloud OAuth credentials (for YouTube API)

### 1. Clone the Repository

```bash
git clone https://github.com/axan-sh/queuerate.git
cd queuerate
```

### 2. Set Up Google OAuth Credentials

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Enable YouTube Data API v3
4. Set up the OAuth consent screen and add your own Google account as a test user
5. Create OAuth 2.0 credentials of the type "Web application"
6. Add authorized redirect URI: `http://localhost:8000/auth/callback`
7. Copy the client ID and client secret

While the consent screen is in "Testing", Google may end your login after 7 days, and you need to log in again.

### 3. Configure Environment Variables

```bash
cp backend/.env.example backend/.env
```

Then fill in `SECRET_KEY` (the output of `openssl rand -hex 32`), `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

### 4. Set Up PostgreSQL

```bash
brew install postgresql@15
brew services start postgresql@15
```

Create the user and database from your `DATABASE_URL` (only once):

```bash
$(brew --prefix postgresql@15)/bin/psql postgres -c "CREATE ROLE queuerate LOGIN PASSWORD 'queuerate'" -c "CREATE DATABASE queuerate OWNER queuerate"
```

The app creates its tables when it starts. PostgreSQL starts by itself when you log in to your Mac.

Or use Docker instead: `docker compose up -d postgres`. It creates the user and database for you.

Now `./start.sh` does the remaining steps for you. To do them by hand, continue below.

### 5. Install Backend Dependencies

```bash
cd backend
python -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate
pip install -r requirements.txt
```

### 6. Start Backend

```bash
cd backend
uvicorn app.main:app
```

Backend will be available at `http://localhost:8000`

### 7. Install Frontend Dependencies

```bash
cd frontend
npm ci
```

### 8. Start Frontend

```bash
cd frontend
npm run build
npm run preview
```

Frontend will be available at `http://localhost:5173`

### 9. Open the Application

Navigate to `http://localhost:5173` and log in with your Google account!

The first account that logs in owns the app, and other accounts are refused. To let more people use it, list all of them, including yourself, in `ALLOWED_EMAILS` in `backend/.env`.

### 10. Open It on Your Phone (Optional)

Set `PHONE_ACCESS=true` in `backend/.env` and restart the app. Without it, the app is not reachable from the network.

Then, in **Settings → Open on Phone**, click **Show QR Code** and scan it with your phone's camera. The code logs the phone in; it works once, within 5 minutes.

- The phone must be on the same Wi-Fi, and the computer must be awake with the app running.
- If macOS asks whether `node` may accept incoming connections, allow it.
- The phone stays logged in for 7 days. After that, scan a new code. Logging out on the phone ends its login right away.
- The connection is not encrypted (plain HTTP), so only use it on a network you trust. The page and the API it uses are reachable from the network; the database and the login with Google are not.

## 📱 Android App

There is also an Android app that works without a computer: it logs in to Google, syncs, and keeps all data on the phone. It is new, and has to be registered with Google by whoever builds it. See [android/README.md](android/README.md).

## 📊 Database Schema

The application uses PostgreSQL with the following tables:

- **users**: User accounts
- **google_tokens**: OAuth tokens for YouTube API
- **channels**: YouTube channels (global)
- **subscriptions**: User-specific channel subscriptions with priorities
- **channel_keywords**: Keywords for filtering videos
- **videos**: YouTube videos
- **watch_list_items**: User-specific video watch list with scores

## 🎯 Usage

### Dashboard

- View all videos from your subscribed channels
- Filter by priority: Must Watch, Good Watch, Normal, Low
- Videos are scored based on:
  - Channel priority (Must Watch: +30, Good Watch: +15, etc.)
  - Keyword matches (+20)
  - Recency (newer videos score higher)
- Click "Watch" to open video on YouTube
- Opening a video marks it as watched (with an Undo)
- Search all stored videos by title or channel name

### Channel Configuration

- View all your subscribed channels
- Set priority level for each channel
- Add keywords to filter important videos
- Enable/disable keyword filtering per channel
- Unsubscribe from channels

- Turn on "Edit Several" to change the priority, tags or Shorts of many channels at once
- "Clean Up" lists channels without new videos, and channels you never watch
- Mute a channel's Shorts in its settings or directly from the Shorts tab

### Backups

- A backup is saved to `backend/backups` every day while the backend is running; the last 7 are kept
- Restore one under Settings with "Restore Backup"
- The files are on the same disk as the database. Set `BACKUP_DIR` in `backend/.env` to a synced folder to be safe if the disk fails, and `BACKUPS_TO_KEEP` to keep more (0 turns backups off)

### Sync

- New videos are fetched every 4 hours while the backend is running. If it was off for longer, it syncs on start
- Set `AUTO_SYNC_INTERVAL_HOURS` in `backend/.env` to change the interval (0 turns it off)
- Click "Sync Videos" to sync right away
- Progress is shown while the sync runs in the background
- Channels synced within the last 5 minutes are skipped
- New videos are found in YouTube's public RSS feeds, which don't count towards the API quota. The API is only used for your list of subscriptions, the details of new videos (50 per unit), and channels whose feed can't be read or that published more than 15 videos since the last sync
- Members-only videos are usually not in the feeds, so they are not added

## 🧪 Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest
```

The tests use a temporary SQLite database and a fake YouTube client, so they need no setup.

The part of the Android app that runs in JavaScript has its own tests:

```bash
cd frontend
npm test
```

## 🔒 Security Notes

- Never commit your `.env` file
- Keep your Google OAuth credentials secure
- Google tokens are encrypted in the database with a key made from `SECRET_KEY`. If you change that key, everyone has to log in again
- PostgreSQL from Homebrew accepts every program on your computer without a password
- Logging out ends the login on the server, so a copied token stops working
- The app is made for your own computer and a trusted home network. It is not hardened for the public internet
- Run a single backend process: logins in progress, sync state and the schedule are kept in memory
- Rotate credentials if exposed

## 🐳 Docker Support

`docker-compose.yml` runs the database, not the app itself. Both ports are only open to your own computer:

- PostgreSQL database with persistent storage
- PgAdmin for database management

Access PgAdmin at `http://localhost:5050`:
- Email: admin@local.com
- Password: admin123

## 📝 API Documentation

Start the app with `./start.sh --dev`, which also reloads it after every change, and visit `http://localhost:8000/docs` for interactive API documentation. Elsewhere, set `ENABLE_DOCS=true`.

### Key Endpoints

- `GET /auth/login` - Initiate Google OAuth
- `GET /auth/me` - Get current user
- `GET /api/subscriptions` - List user subscriptions
- `PUT /api/subscriptions/{id}` - Update subscription settings
- `GET /api/videos` - Get filtered videos
- `POST /api/sync` - Trigger manual sync

## 🎨 Screenshots

### Channels
![Channels](docs/images/channels.jpg)

### On a phone
![Dashboard on a phone](docs/images/phone.jpg)

## 🆘 Troubleshooting

- **Backend not starting:** check that PostgreSQL is running (`brew services list` or `docker ps`), and check `backend/.env`
- **Can't log in:** the redirect URI in Google Cloud must match exactly, the YouTube Data API v3 must be enabled, and your account must be a test user
- **More about how it works:** see [docs/architecture-overview.md](docs/architecture-overview.md)

## 🤝 Contributing

This is a personal project, but contributions are welcome!

1. Fork the repository
2. Create your feature branch
3. Commit your changes
4. Push to the branch
5. Open a Pull Request

## 📄 License

[MIT](LICENSE)

This project is not affiliated with, endorsed by or sponsored by YouTube or Google. YouTube is a trademark of Google LLC.

## 👨‍💻 Author

Akansh Saxena

## 🙏 Acknowledgments

- YouTube Data API v3
- FastAPI framework
- React and Tailwind CSS communities


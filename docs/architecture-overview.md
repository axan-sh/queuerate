# 🏗️ Queuerate - Architecture Overview

## 📋 Table of Contents
1. [System Architecture](#system-architecture)
2. [Technology Stack](#technology-stack)
3. [Application Layers](#application-layers)
4. [Data Flow](#data-flow)
5. [Database Architecture](#database-architecture)
6. [API Architecture](#api-architecture)
7. [Authentication & Authorization](#authentication--authorization)
8. [Background Services](#background-services)
9. [Performance Optimizations](#performance-optimizations)
10. [Security Architecture](#security-architecture)
11. [Deployment Architecture](#deployment-architecture)

---

## 🎯 System Architecture

### High-Level Overview

The Queuerate follows a **three-tier architecture** pattern:

```
┌─────────────────────────────────────────────────────────────┐
│                    Presentation Layer                       │
│              React SPA (Vite + Tailwind CSS)                │
│                  Port: 5173 (Development)                  │
└──────────────────────┬──────────────────────────────────────┘
                       │ HTTP/REST API (JWT Bearer Tokens)
                       │
┌──────────────────────▼──────────────────────────────────────┐
│                    Application Layer                         │
│              FastAPI (Python 3.13+)                         │
│                  Port: 8000                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │   API Routes │  │   Services   │  │   Utils      │      │
│  │   (REST)     │  │  (Business   │  │  (Helpers)   │      │
│  │              │  │   Logic)     │  │              │      │
│  └──────────────┘  └──────────────┘  └──────────────┘      │
└──────────────────────┬──────────────────────────────────────┘
                       │ SQLAlchemy ORM
                       │
┌──────────────────────▼──────────────────────────────────────┐
│                      Data Layer                              │
│              PostgreSQL 15+                                 │
│                  Port: 5432                                 │
│  ┌────────────────────────────────────────────────────┐    │
│  │  Users | Channels | Subscriptions | Videos | ...   │    │
│  └────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘

External Services:
  ┌──────────────────┐
  │  Google OAuth2   │
  │  YouTube Data    │
  │  API v3          │
  └──────────────────┘
```

### Architecture Principles

1. **Separation of Concerns**: Clear boundaries between presentation, business logic, and data layers
2. **RESTful API Design**: Stateless API endpoints following REST conventions
3. **Multi-User Isolation**: User-specific data isolation at database and application level
4. **Incremental Sync**: Optimized data synchronization to minimize API calls
5. **Performance First**: SQL-level filtering, query optimization, and efficient data structures

---

## 🛠️ Technology Stack

### Backend Stack

| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Runtime** | Python | 3.13+ | Application runtime |
| **Framework** | FastAPI | Latest | Async web framework |
| **ASGI Server** | Uvicorn | Latest | Production ASGI server |
| **ORM** | SQLAlchemy | 2.0+ | Database abstraction |
| **Database Driver** | psycopg | Latest | PostgreSQL adapter |
| **Migrations** | Alembic | Latest | Database versioning |
| **Authentication** | PyJWT | Latest | JWT token handling |
| **OAuth** | google-auth-oauthlib | Latest | Google OAuth2 integration |
| **YouTube API** | google-api-python-client | Latest | YouTube Data API v3 |
| **Validation** | Pydantic | Latest | Data validation & serialization |
| **Config** | pydantic-settings | Latest | Environment configuration |

### Frontend Stack

| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Framework** | React | 18+ | UI framework |
| **Build Tool** | Vite | 5+ | Fast build tool & dev server |
| **Styling** | Tailwind CSS | 3+ | Utility-first CSS |
| **Routing** | React Router DOM | Latest | Client-side routing |
| **HTTP Client** | Axios | Latest | API communication |
| **Icons** | Lucide React | Latest | Icon library |

### Database

| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Database** | PostgreSQL | 15+ | Relational database |
| **Connection Pool** | SQLAlchemy Pool | - | Connection management |

---

## 📦 Application Layers

### Backend Layer Structure

```
backend/app/
├── main.py                 # FastAPI application entry point
├── config.py              # Configuration management (Pydantic Settings)
├── db.py                  # Database connection & session management
├── models.py              # SQLAlchemy ORM models
├── schemas.py             # Pydantic schemas (request/response validation)
├── crud.py                # Database operations (CRUD functions)
├── services.py            # Business logic (sync, recalculation)
│
├── api/                   # API route handlers
│   ├── auth.py           # Authentication endpoints
│   ├── subscriptions.py  # Channel subscription management
│   ├── videos.py         # Video listing & filtering
│   ├── sync.py           # Manual sync trigger
│   └── settings.py       # Account settings, backup/restore
│
└── utils/                 # Utility functions
    ├── auth.py           # JWT token creation/validation
    ├── youtube.py        # YouTube API client & data fetching
    └── scoring.py        # Video characteristics (Shorts detection, zero duration)
```

### Frontend Layer Structure

```
frontend/src/
├── main.jsx              # Application entry point
├── App.jsx               # Root component with routing
├── api.js                # Axios instance & API client
│
├── components/            # Reusable UI components
│   ├── Layout.jsx        # Main layout wrapper with navigation
│   ├── ProfileDropdown.jsx  # User profile menu (settings access)
│   ├── DateFilter.jsx    # Beautiful calendar-style date picker
│   ├── ChannelConfig.jsx # Channel configuration panel with keywords
│   └── VideoCard.jsx     # Individual video card with status controls
│
└── pages/                # Page-level components
    ├── LoginPage.jsx     # OAuth login page
    ├── DashboardPage.jsx # Main dashboard with Videos/Shorts tabs
    │                       # Features:
    │                       # - Separate tabs for Videos and Shorts
    │                       # - Duration slider filter (custom pointer-based)
    │                       # - 6 sorting options
    │                       # - Priority, Status, Content Type filters
    │                       # - Client-side filtering and pagination
    ├── ChannelsPage.jsx   # Channel management with split view
    │                       # - Channel list on left
    │                       # - Configuration panel on right
    │                       # - Keyword management (Must Watch/Good Watch)
    └── SettingsPage.jsx   # Account settings
                            # - User statistics (8 cards)
                            # - Backup/Restore functionality
```

---

## 🔄 Data Flow

### Authentication Flow

```
1. User clicks "Login with Google"
   └─> Frontend redirects to: /auth/login
   
2. Backend generates OAuth URL
   └─> Redirects to Google OAuth consent screen
   
3. User authorizes application
   └─> Google redirects to: /auth/callback?code=...
   
4. Backend exchanges code for tokens
   ├─> Fetches user info from Google
   ├─> Creates/updates User record
   ├─> Stores GoogleToken (access_token, refresh_token)
   └─> Generates JWT token
   
5. Backend redirects to frontend with JWT
   └─> Frontend stores JWT in localStorage
   
6. Subsequent requests include JWT in Authorization header
   └─> Backend validates JWT and extracts user_id
```

### Video Sync Flow

```
1. User triggers sync (manual or scheduled)
   └─> POST /api/sync
   
2. Backend retrieves user's GoogleToken
   ├─> Refreshes token if expired
   └─> Creates YouTube API client
   
3. For each subscribed channel:
   ├─> Fetch channel videos from YouTube API
   │   ├─> Get uploads playlist ID
   │   ├─> Paginate through playlist items
   │   └─> Fetch video details (snippet, contentDetails)
   │
   ├─> Filter videos:
   │   ├─> Skip zero-duration videos (scheduled/deleted)
   │   ├─> Check if video already exists
   │   └─> Apply keyword filtering (if enabled)
   │
   ├─> Create/update Video records
   └─> Create/update WatchListItem records
   
4. Update channel.last_synced timestamp
5. Return sync summary to frontend
```

### Video Query Flow

```
1. User selects tab (Videos or Shorts) and applies filters
   └─> GET /api/videos?filter=must_watch&date=last_7_days&exclude_shorts=true
   OR
   └─> GET /api/videos?date=last_7_days&shorts_only=true
   
2. Backend validates JWT and extracts user_id
   
3. Build optimized SQL query:
   ├─> Join watch_list_items → videos → subscriptions → channels
   ├─> Apply SQL-level filters:
   │   ├─> User isolation (watch_list_item.user_id = user_id)
   │   ├─> Date range (published_at >= start AND <= end)
   │   ├─> Priority (check subscription.priority and keywords)
   │   ├─> Status (watch_list_item.status = 0/1/2)
   │   ├─> Content type (watch_list_item.content_type)
   │   ├─> Shorts filter (if exclude_shorts or shorts_only)
   │   └─> Zero duration exclusion (PT0S, P0D, P0%, PT0%)
   ├─> Apply limit at SQL level (default: 100)
   └─> Order by published_at DESC
   
4. Execute query (single database call with eager loading)
   
5. Client-side filtering and sorting:
   ├─> Videos Tab:
   │   ├─> Filter out Shorts (duration ≤ 3 min AND square or vertical)
   │   ├─> Apply duration range filter (slider: min to max minutes)
   │   ├─> Apply selected sort (6 options)
   │   └─> Paginate results (20 per page)
   │
   └─> Shorts Tab:
       ├─> Filter only Shorts (duration ≤ 3 min AND square or vertical)
       ├─> Apply selected sort (6 options)
       └─> Paginate results (20 per page)
   
6. Serialize to Pydantic schemas
7. Return JSON response with all video data
8. Frontend renders paginated, filtered, sorted videos
```

---

## 🗄️ Database Architecture

### Entity Relationship Diagram

```
┌─────────────┐
│    users    │
│─────────────│
│ id (PK)     │
│ email       │
│ display_name│
│ created_at  │
└──────┬──────┘
       │ 1
       │
       │ N
┌──────▼──────────┐      ┌──────────────┐
│ google_tokens   │      │ subscriptions│
│────────────────│      │──────────────│
│ user_id (FK)   │      │ id (PK)      │
│ access_token   │      │ user_id (FK)  │
│ refresh_token  │      │ channel_id(FK)│
│ token_expiry   │      │ priority      │
│ scopes         │      │ content_type  │
└────────────────┘      │ include_keywords│
                        └──────┬───────┘
                               │ N
                               │
                               │ 1
                        ┌──────▼──────┐
                        │  channels   │
                        │────────────│
                        │ id (PK)    │
                        │ yt_channel_id│
                        │ title      │
                        │ description │
                        │ content_type│
                        │ last_synced│
                        └──────┬──────┘
                               │ 1
                               │
                               │ N
                        ┌──────▼──────┐
                        │   videos    │
                        │────────────│
                        │ id (PK)    │
                        │ yt_video_id│
                        │ channel_id │
                        │ title      │
                        │ duration   │
                        │ dimension  │
                        │ published_at│
                        └──────┬──────┘
                               │ 1
                               │
                               │ N
                        ┌──────▼──────────┐
                        │watch_list_items│
                        │────────────────│
                        │ id (PK)        │
                        │ user_id (FK)   │
                        │ video_id (FK)  │
                        │ status         │
                        │ content_type   │
                        │ created_at     │
                        │ updated_at     │
                        └────────────────┘
                               │
                               │ N
                               │
                        ┌──────▼──────────┐
                        │channel_keywords │
                        │────────────────│
                        │ id (PK)        │
                        │ subscription_id│
                        │ keyword        │
                        │ priority       │
                        └────────────────┘
```

### Key Design Decisions

1. **Global Channels Table**: Channels are shared across users to avoid duplication
2. **User-Specific Subscriptions**: Each user has their own subscription settings (priority, keywords)
3. **Global Videos Table**: Videos are shared but filtered per-user via watch_list_items
4. **Watch List Items**: User-specific metadata (status, content_type) linked to videos
5. **Cascade Deletes**: Deleting a user cascades to their subscriptions and watch list items

### Indexes

```sql
-- Performance-critical indexes
CREATE INDEX idx_videos_yt_id ON videos(yt_video_id);
CREATE INDEX idx_videos_channel_published ON videos(channel_id, published_at);
CREATE INDEX idx_videos_published_at ON videos(published_at);
CREATE INDEX idx_watch_list_user_video ON watch_list_items(user_id, video_id);
CREATE INDEX idx_user_status ON watch_list_items(user_id, status);
CREATE INDEX idx_subscriptions_user_channel ON subscriptions(user_id, channel_id);
CREATE INDEX idx_channel_keywords_subscription ON channel_keywords(subscription_id);
CREATE INDEX idx_channel_keywords_subscription_priority ON channel_keywords(subscription_id, priority);
```

---

## 🌐 API Architecture

### RESTful Endpoint Design

#### Authentication Endpoints
```
GET  /auth/login          # Initiate OAuth flow
GET  /auth/callback       # OAuth callback handler
GET  /api/me              # Get current user info
```

#### Subscription Management
```
GET    /api/subscriptions              # List user subscriptions
POST   /api/subscriptions             # Add new subscription
PUT    /api/subscriptions/{id}        # Update subscription settings
DELETE /api/subscriptions/{id}        # Unsubscribe from channel
POST   /api/subscriptions/keywords    # Add keyword to subscription (with priority: must_watch or good_watch)
DELETE /api/subscriptions/keywords/{id} # Remove keyword
```

#### Video Management
```
GET  /api/videos                      # List videos with filters
     Query params:
     - filter: priority filter (must_watch, good_watch, normal, all)
     - date: date filter (today, yesterday, last_7_days, YYYY-MM-DD)
     - watched: status filter (all, watched, not_watched, not_interested)
     - content_type: content type filter
     - shorts_only: boolean (only return shorts)
     - exclude_shorts: boolean (exclude shorts from results)
     - limit: max results (default: 100)
     - timezone_offset: user's timezone offset in minutes
POST /api/videos/{video_id}/status    # Update video status (0/1/2)
```

#### Sync & Settings
```
POST /api/sync                        # Trigger manual sync
GET  /api/settings/stats               # Get user statistics
GET  /api/settings/backup             # Download backup file
POST /api/settings/restore            # Restore from backup
```

### Request/Response Patterns

#### Request Headers
```http
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
```

#### Response Format
```json
{
  "data": [...],
  "message": "Success",
  "status": "ok"
}
```

#### Error Response Format
```json
{
  "detail": "Error message",
  "status_code": 400
}
```

### Query Parameters

#### Video Filtering
- `filter`: `must_watch` | `good_watch` | `normal` | `all`
- `date`: `today` | `yesterday` | `last_7_days` | `YYYY-MM-DD`
- `timezone_offset`: Integer (minutes from UTC)
- `watched`: `all` | `watched` | `not_watched` | `not_interested`
- `content_type`: `music` | `gaming` | `education` | `news` | `sports` | `technology` | `entertainment`
- `shorts_only`: Boolean (default: false) - Only return YouTube Shorts
- `exclude_shorts`: Boolean (default: false) - Exclude Shorts from results
- `limit`: Integer (default: 100)

#### Client-Side Filtering & Sorting (Frontend)

The frontend performs additional filtering and sorting after receiving data from the API:

- **Shorts Detection**: 
  - Duration ≤ 3 minutes
  - Aspect ratio check: height > width (vertical video)
  - Applied to separate Videos/Shorts into tabs
  
- **Duration Range Slider**: 
  - Custom pointer-based drag system for smooth interaction
  - Integer minute values (e.g., "14m", "43m")
  - Dynamic min/max bounds based on filtered video set
  - Minimum 1-minute difference enforced between handles
  - Visual feedback on handle drag (scaling effect)
  - Only shown when videos exist with varying durations
  
- **Sorting Options** (Applied to both Videos and Shorts tabs):
  - **Published Time (Newest First)** - Default
  - **Published Time (Oldest First)**
  - **Duration (Shortest First)**
  - **Duration (Longest First)**
  - **Channel Name (A-Z)**
  - **Video Name (A-Z)**
  
- **Performance**: Uses React `useMemo` hooks for efficient re-computation only when dependencies change

---

## 🔐 Authentication & Authorization

### JWT Token Structure

```json
{
  "sub": "4",                    // User ID (string per JWT spec)
  "exp": 1763616315,            // Expiration timestamp
  "jti": "kX3v..."              // ID of this login, stored in revoked_logins on logout
}
```

### Token Lifecycle

1. **Creation**: Generated after successful OAuth callback
2. **Storage**: Frontend stores in `localStorage`
3. **Validation**: Backend validates on each protected request
4. **Expiration**: 7 days (configurable)
5. **Refresh**: User must re-authenticate after expiration

### OAuth2 Flow Details

#### Scopes Required
```python
GOOGLE_SCOPES = [
    "openid",  # Required - must be first
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/youtube.readonly",
]
```

#### Token Storage
- **Access Token**: Stored encrypted in the `google_tokens` table
- **Refresh Token**: Stored encrypted in the `google_tokens` table
- **Token Expiry**: Calculated and stored for automatic refresh
- **Token Refresh**: Handled automatically by `google-auth` library

### Authorization Model

- **User Isolation**: All queries filtered by `user_id` from JWT
- **No Role-Based Access**: All authenticated users have same permissions
- **Resource Ownership**: Users can only access their own data

---

## ⚙️ Background Services

### Sync Service Architecture

```python
sync_user_subscriptions(user_id)
├─> Get user's GoogleToken
├─> Refresh token if expired
├─> Create YouTube API client
│
├─> Fetch subscriptions from YouTube API
│   └─> Batch fetch channel details
│
├─> Process channels in parallel (ThreadPoolExecutor, max 5 workers)
│   ├─> For each channel:
│   │   ├─> Check if recently synced (skip if < 5 minutes)
│   │   ├─> Fetch videos newer than last_synced
   │   │   ├─> Filter zero-duration videos
   │   │   ├─> Early exit if 10 consecutive existing videos
   │   │   ├─> Apply keyword filtering
   │   │   └─> Create/update database records
│   │
│   └─> Batch commit every 50 videos
│
└─> Update channel.last_synced timestamps
```

### Performance Optimizations

1. **Incremental Sync**: Only fetch videos newer than `last_synced`
2. **Parallel Processing**: Process up to 5 channels simultaneously
3. **Early Exit**: Stop fetching when encountering existing videos
4. **Batch Commits**: Commit every 50 videos instead of per-channel
5. **Smart Skip**: Skip channels synced within last 5 minutes

---

## 🚀 Performance Optimizations

### Database Query Optimization

#### SQL-Level Filtering
```python
# ✅ CORRECT - Filter at SQL level
from sqlalchemy.orm import joinedload

query = db.query(WatchListItem).join(
    Video, WatchListItem.video_id == Video.id
).join(
    Subscription, 
    and_(
        Video.channel_id == Subscription.channel_id,
        Subscription.user_id == user_id
    )
).filter(
    and_(
        WatchListItem.user_id == user_id,
        Video.published_at >= start_date,
        Video.published_at <= end_date,
        Subscription.priority == 'must_watch',
        # Exclude zero-duration videos (scheduled/deleted)
        Video.duration != 'PT0S',
        Video.duration != 'P0D',
        ~Video.duration.like('P0%'),
        ~Video.duration.like('PT0%')
    )
).options(
    joinedload(WatchListItem.video).joinedload(Video.channel)
).order_by(
    desc(Video.published_at)
).limit(limit).all()

# ❌ WRONG - Filter in Python (causes N+1 queries and slow performance)
items = db.query(WatchListItem).all()
filtered = [item for item in items if item.video.published_at >= start_date]
```

#### Query Performance Metrics

| Operation | Before | After | Improvement |
|-----------|--------|-------|-------------|
| Filtered video query | ~17 seconds | <1 second | 94% faster |
| API calls per sync | ~500-1000 | ~50-200 | 80% reduction |
| Sync time (300 channels) | ~10-15 min | ~2-3 min | 70% faster |
| Database commits | 300+ | ~10-20 | 95% reduction |

### Caching Strategy

- **No Application-Level Cache**: Data is always fresh from database
- **Database Query Cache**: PostgreSQL's built-in query cache
- **Connection Pooling**: SQLAlchemy connection pool (default: 5 connections)

### API Response Optimization

1. **Eager Loading**: Use `joinedload()` to prevent N+1 queries
2. **Pagination**: Apply limits at SQL level
3. **Selective Fields**: Only fetch required columns
4. **Compression**: FastAPI automatically compresses responses

---

## 🔒 Security Architecture

### Data Protection

1. **JWT Tokens**: Signed with SECRET_KEY (random, from `openssl rand -hex 32`)
2. **OAuth Tokens**: Encrypted in the database with a key derived from SECRET_KEY
3. **SQL Injection**: Prevented by SQLAlchemy ORM parameterized queries
4. **XSS Protection**: React automatically escapes user input
5. **CORS**: Configured to allow only frontend origin
6. **Accounts**: Only the first account, or those in `ALLOWED_EMAILS`, can log in
7. **Login**: Tied to the browser that started it by a cookie; attempts are limited per device
8. **Network**: Closed unless `PHONE_ACCESS=true`. The page server passes on only listed addresses, never `/auth/callback`
9. **Headers**: Content Security Policy, no framing, no content type guessing
10. **Uploads**: Limited in size, also after unpacking

### Input Validation

- **Pydantic Schemas**: All request/response data validated
- **SQLAlchemy Types**: Database-level type enforcement
- **JWT Validation**: Token signature and expiration checked

### User Data Isolation

- **Database Level**: All queries filtered by `user_id`
- **Application Level**: JWT validation ensures user context
- **Shared Tables**: Channels and videos are shared by all users; a restore only adds missing ones

---

## 🐳 Deployment Architecture

### Development Setup

```
┌─────────────────┐
│  Local Machine  │
│                 │
│  ┌───────────┐  │
│  │  React    │  │  Port 5173
│  │  (Vite)   │  │
│  └─────┬─────┘  │
│        │        │
│  ┌─────▼─────┐  │
│  │  FastAPI  │  │  Port 8000
│  │  (Uvicorn)│  │
│  └─────┬─────┘  │
│        │        │
│  ┌─────▼─────┐  │
│  │ PostgreSQL│  │  Port 5432
│  │  (Docker) │  │
│  └───────────┘  │
└─────────────────┘
```

### Production Setup (Recommended)

```
┌─────────────────────────────────────────┐
│         Reverse Proxy (Nginx)           │
│         Port 80/443 (HTTPS)             │
└──────────────┬──────────────────────────┘
               │
    ┌──────────┴──────────┐
    │                     │
┌───▼────┐         ┌──────▼────┐
│ React  │         │  FastAPI  │
│ Build  │         │  (Gunicorn│
│ (Static│         │  + Uvicorn│
│  Files)│         │  Workers) │
└────────┘         └──────┬────┘
                          │
                   ┌──────▼────┐
                   │ PostgreSQL│
                   │  (Managed)│
                   └───────────┘
```

### Environment Configuration

#### Backend Environment Variables
```bash
DATABASE_URL=postgresql+psycopg://user:pass@host:5432/dbname
SECRET_KEY=<output of: openssl rand -hex 32>
GOOGLE_CLIENT_ID=<from Google Cloud Console>
GOOGLE_CLIENT_SECRET=<from Google Cloud Console>
GOOGLE_REDIRECT_URI=http://localhost:8000/auth/callback
FRONTEND_URL=http://localhost:5173
```

#### Frontend Environment Variables
```bash
# Optional. By default, requests go to the address of the page and Vite passes them on to the backend.
# Set it for a production build whose backend has another address.
VITE_API_URL=https://api.example.com
```

---

## 📊 Monitoring & Observability

### Logging Strategy

- **Structured Logging**: Python `logging` module with levels (DEBUG, INFO, WARNING, ERROR)
- **Request Logging**: FastAPI automatic request/response logging
- **Error Tracking**: Comprehensive exception handling with stack traces
- **Sync Progress**: Detailed logging during video sync operations

### Health Checks

```
GET /api/health
Response: {"status": "ok", "database": "connected"}
```

### Metrics to Monitor

1. **API Response Times**: Track endpoint performance
2. **Database Query Times**: Monitor slow queries
3. **YouTube API Quota**: Track API usage
4. **Sync Duration**: Monitor background job performance
5. **Error Rates**: Track 4xx/5xx responses

---

## 🔄 Data Synchronization Strategy

### Incremental Sync Algorithm

```python
def sync_channel_videos(channel_id, last_synced):
    # Calculate cutoff date
    cutoff_date = last_synced or (now - timedelta(days=15))
    
    # Fetch videos from YouTube API
    videos = get_channel_videos(youtube, channel_id, days=None)
    
    # Filter videos newer than cutoff
    new_videos = [v for v in videos if v.published_at >= cutoff_date]
    
    # Process only new videos
    for video in new_videos:
        if video_exists(video.yt_video_id):
            continue  # Skip existing
        create_video(video)
    
    # Update last_synced
    channel.last_synced = now
```

### Sync Triggers

1. **Manual Sync**: User clicks "Sync Now" button
2. **Scheduled Sync**: Background scheduler (currently disabled)
3. **On-Demand**: Triggered after subscription changes

---

## 🎯 Key Architectural Decisions

### Why FastAPI?
- **Async Support**: Native async/await for I/O-bound operations
- **Type Safety**: Pydantic validation and type hints
- **Performance**: One of the fastest Python frameworks
- **Auto Documentation**: OpenAPI/Swagger docs generated automatically

### Why SQLAlchemy 2.0?
- **ORM Benefits**: Object-relational mapping
- **Type Safety**: Type hints and validation
- **Migration Support**: Alembic integration
- **Query Builder**: Flexible query construction

### Why React + Vite?
- **Component Reusability**: Modular UI components
- **Fast Development**: Vite's HMR (Hot Module Replacement)
- **Modern Tooling**: Latest JavaScript features
- **Performance**: Optimized production builds

### Why PostgreSQL?
- **Reliability**: ACID compliance
- **Performance**: Excellent query optimizer
- **Features**: JSON support, full-text search, etc.
- **Scalability**: Handles large datasets efficiently

---

## 🎨 UI/UX Architecture

### Dashboard Tab System

The dashboard implements a **two-tab architecture** for optimal content organization:

```
┌─────────────────────────────────────────────────┐
│  [Videos Tab] [Shorts Tab]                      │
├─────────────────────────────────────────────────┤
│  Filters Section (Collapsible)                  │
│  ├─ Date Filter (Calendar Picker)               │
│  ├─ Priority Filters (Must Watch, Good, Normal) │
│  ├─ Status Filters (Watched, Not Watched, etc)  │
│  ├─ Content Type Filters (Music, Gaming, etc)   │
│  ├─ Duration Slider (Custom Pointer-Based)      │
│  └─ Sort Dropdown (6 options)                   │
├─────────────────────────────────────────────────┤
│  Video Grid (Paginated, 20 per page)            │
│  ├─ Video Card with thumbnail                   │
│  ├─ Channel info, duration, publish date        │
│  └─ Status controls (Watch, Not Interested)     │
└─────────────────────────────────────────────────┘
```

### Duration Slider Implementation

**Custom Pointer-Based Drag System:**
- No native HTML range inputs used (avoids browser compatibility issues)
- Implements `onPointerDown`, `onPointerMove`, `onPointerUp` events
- Dynamic handle detection based on click position
- Uses `setPointerCapture()` for smooth dragging across the entire document
- Visual feedback with scaling effects on active handle
- Enforces constraints (min/max bounds, 1-minute minimum difference)

**Key Features:**
```javascript
// Intelligent handle selection
const clickValue = Math.round(minBound + clickPercent * range)
const distToMin = Math.abs(clickValue - currentMin)
const distToMax = Math.abs(clickValue - currentMax)
const handle = distToMin <= distToMax ? 'min' : 'max'

// Constraint enforcement
const newMin = Math.max(minBound, Math.min(clickValue, currentMax - 1))
const newMax = Math.min(maxBound, Math.max(clickValue, currentMin + 1))
```

### React State Management

**State Architecture:**
```javascript
// Tab management
const [activeTab, setActiveTab] = useState('videos')

// Filter states
const [selectedPriorities, setSelectedPriorities] = useState(['all'])
const [selectedDate, setSelectedDate] = useState('last_7_days')
const [durationRange, setDurationRange] = useState([0, 0])
const [sortBy, setSortBy] = useState('published_time_newest')

// Data states
const [allVideos, setAllVideos] = useState([])
const [allShorts, setAllShorts] = useState([])

// Computed with useMemo (automatic re-computation)
const filteredAndSortedVideos = useMemo(() => {
  // Apply filters and sorting
}, [allVideos, selectedPriorities, durationRange, sortBy])
```

### Performance Optimizations

1. **useMemo for Expensive Computations**: All filtering and sorting operations use `useMemo` to prevent unnecessary re-calculations
2. **Separate Data Fetching**: Videos and Shorts fetched separately when tab changes
3. **Client-Side Filtering**: Instant response for duration slider and sorting (no API calls)
4. **Eager Loading**: Backend uses `joinedload()` to prevent N+1 queries
5. **Pagination**: Only render 20 items at a time, reducing DOM size

---

## 🔮 Future Architecture Considerations

### Potential Enhancements

1. **Caching Layer**: Redis for frequently accessed data
2. **Message Queue**: Celery + RabbitMQ for async tasks
3. **Search**: Elasticsearch for full-text video search
4. **CDN**: CloudFront/Cloudflare for static assets
5. **Microservices**: Split into auth, sync, and API services
6. **GraphQL**: Alternative to REST for flexible queries
7. **WebSockets**: Real-time sync progress updates
8. **Container Orchestration**: Kubernetes for scaling

---

## 📚 References

- [FastAPI Documentation](https://fastapi.tiangolo.com/)
- [SQLAlchemy 2.0 Documentation](https://docs.sqlalchemy.org/en/20/)
- [React Documentation](https://react.dev/)
- [YouTube Data API v3](https://developers.google.com/youtube/v3)
- [Google OAuth2](https://developers.google.com/identity/protocols/oauth2)

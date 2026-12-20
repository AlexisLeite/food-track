CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  session_token TEXT NOT NULL UNIQUE REFERENCES sessions(token) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  reminder_date TEXT
);

CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, username TEXT);
CREATE TABLE logins(token TEXT PRIMARY KEY, verifier TEXT, code TEXT, user_id INTEGER, expires INTEGER);
CREATE TABLE sessions(hash TEXT PRIMARY KEY, user_id INTEGER, expires INTEGER);
CREATE TABLE orders(id TEXT PRIMARY KEY, user_id INTEGER, idem TEXT, data TEXT, receipt TEXT, status TEXT DEFAULT 'pending',
 reason TEXT, admin_id INTEGER, created INTEGER, decided INTEGER, admin_sent INTEGER DEFAULT 0, user_sent INTEGER DEFAULT 0, UNIQUE(user_id, idem));

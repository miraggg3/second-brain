-- "Вместе": a habit shared with friends. The server only knows the shared
-- habit's name and emoji, who is in it (Telegram name and photo) and on
-- which days each member marked it done. Private habits never come here.
CREATE TABLE teams (
  id        TEXT    PRIMARY KEY,
  name      TEXT    NOT NULL,
  emoji     TEXT    NOT NULL DEFAULT '',
  owner_id  INTEGER NOT NULL,
  created   INTEGER NOT NULL
);
CREATE INDEX teams_owner ON teams (owner_id);

CREATE TABLE members (
  team_id   TEXT    NOT NULL,
  user_id   INTEGER NOT NULL,
  name      TEXT    NOT NULL DEFAULT '',
  photo     TEXT,
  habit_id  TEXT,                      -- the member's own habit linked to the team
  joined    INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX members_user ON members (user_id);

CREATE TABLE checkins (
  team_id   TEXT    NOT NULL,
  user_id   INTEGER NOT NULL,
  day       TEXT    NOT NULL,          -- member's local day "YYYY-MM-DD"
  PRIMARY KEY (team_id, user_id, day)
);

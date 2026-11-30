-- Bot in a group chat for a shared habit (Premium owner): the chat it posts
-- to, the owner's time zone and language, and the local day of the last
-- evening summary (so it is posted once a day).
ALTER TABLE teams ADD COLUMN chat_id   INTEGER;
ALTER TABLE teams ADD COLUMN tz        TEXT;
ALTER TABLE teams ADD COLUMN lang      TEXT;
ALTER TABLE teams ADD COLUMN last_post TEXT;

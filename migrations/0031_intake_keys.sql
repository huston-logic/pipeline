-- POST /intake duplicate guard (run 17): one row per payment key the site template sent, so the same sale posted twice,
-- even in the same second, makes one record. Only the SHA-256 hex of the key is stored, never the key. A delivery
-- record like `email_log`: written in the same batch as the change it guards, but with no audit row of its own, never
-- undone (undoing the deal leaves the key used) and never exported. `deal_id` has no foreign key on purpose.
-- Rows are kept, never purged: one small row (about 100 bytes) per paid enquiry, so the table stays tiny.

CREATE TABLE intake_keys (
  key_hash TEXT PRIMARY KEY,
  deal_id TEXT NOT NULL,
  received_at TEXT NOT NULL
) STRICT;

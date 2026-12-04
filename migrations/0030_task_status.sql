-- 0030: every task has a status: not_started, in_progress, blocked, archived or completed (fixed keys and labels), and
-- a blocked task may say why in blocked_reason (1 to 500 characters, only while it is blocked; the service checks that).
-- done_at stays "when the task was closed": completed and archived tasks have it, the other three do not, so every read
-- of open tasks (done_at IS NULL) is unchanged. Tasks already done become completed; all others start not_started.
-- This is not an audited change and does not bump versions. A row without status in an old audit snapshot reads its
-- status from done_at (src/db/task-status.ts).

ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'blocked', 'archived', 'completed'));
ALTER TABLE tasks ADD COLUMN blocked_reason TEXT CHECK (blocked_reason IS NULL OR length(blocked_reason) BETWEEN 1 AND 500);

UPDATE tasks SET status = 'completed' WHERE done_at IS NOT NULL;

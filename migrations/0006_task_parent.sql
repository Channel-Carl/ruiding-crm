-- Sub-tasks: one level under a root task (parent_task_id -> task.id)
ALTER TABLE task ADD COLUMN parent_task_id INTEGER REFERENCES task (id) ON DELETE RESTRICT;

CREATE INDEX idx_task_parent ON task (parent_task_id, status, due_at, id)
  WHERE archived_at IS NULL AND parent_task_id IS NOT NULL;

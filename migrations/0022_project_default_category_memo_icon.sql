ALTER TABLE projects ADD COLUMN default_category_id TEXT REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE memos ADD COLUMN icon TEXT;

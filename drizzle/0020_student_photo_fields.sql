alter table students
  add column if not exists photo_url text,
  add column if not exists photo_public_id text;

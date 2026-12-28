-- employees.avatar_path を公開 URL から Storage のパスに直す
--
-- avatars は非公開バケットなので公開 URL では画像を読めず、アップロードしても
-- 表示されなかった。今後はパス（{org_id}/{employee_id}/avatar.{ext}）を保存し、
-- 表示のたびに署名 URL を作る。保存済みの値も同じ形に揃える。
update public.employees
set avatar_path = split_part(avatar_path, '/object/public/avatars/', 2)
where avatar_path like '%/object/public/avatars/%';

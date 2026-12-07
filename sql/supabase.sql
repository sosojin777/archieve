-- 高専アーカイブ：保存先（Supabase）の準備。Supabaseの「SQL Editor」に全部貼り付けて、1回だけ実行します。
-- 何をするか：①管理者の名簿 ②過去問の表 ③「許可がなければ公開できない」ルール ④閲覧・編集の権限 ⑤PDFの置き場2つ

create extension if not exists pgcrypto;

-- ① 管理者の名簿（ここに載っているアカウントだけが、保存・公開・削除できます）
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ② 過去問の表（1行＝「科目　年度」の過去問1件）
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  subject text not null default '',            -- 科目（時間割の科目名）
  year int,                                    -- 年度（西暦）
  name text not null,                          -- 「科目　年度」
  pages int,
  status text not null default 'draft' check (status in ('draft', 'published')),  -- draft＝公開前 / published＝公開中
  draft_path text,                             -- 公開前のPDF（非公開の置き場 drafts）
  public_path text,                            -- 公開中のPDF（公開の置き場 public-exams）
  permission_who text,                         -- 許可をもらった相手
  permission_date date,                        -- 許可をもらった日
  permission_note text,                        -- メモ
  personal_info_checked boolean not null default false,  -- 氏名・学籍番号などが写っていないことを確認した
  created_at timestamptz not null default now(),
  published_at timestamptz,
  -- ③ 許可の記録がそろっていないと、公開（published）にできません（アプリの不具合があっても守られます）
  constraint exams_publish_needs_permission check (
    status <> 'published'
    or (coalesce(length(trim(permission_who)), 0) > 0
        and permission_date is not null
        and personal_info_checked
        and public_path is not null)
  )
);

-- ④ 権限：公開中の行は誰でも読める。それ以外の読み書きは管理者だけ。
alter table public.admins enable row level security;
alter table public.exams enable row level security;

drop policy if exists admins_self_select on public.admins;
create policy admins_self_select on public.admins for select to authenticated using (user_id = auth.uid());

drop policy if exists exams_public_read_published on public.exams;
create policy exams_public_read_published on public.exams for select to anon, authenticated using (status = 'published');

drop policy if exists exams_admin_all on public.exams;
create policy exams_admin_all on public.exams for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ⑤ PDFの置き場：drafts（非公開）と public-exams（公開）
insert into storage.buckets (id, name, public) values ('drafts', 'drafts', false) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('public-exams', 'public-exams', true) on conflict (id) do nothing;

drop policy if exists drafts_admin_all on storage.objects;
create policy drafts_admin_all on storage.objects for all to authenticated
  using (bucket_id = 'drafts' and public.is_admin()) with check (bucket_id = 'drafts' and public.is_admin());

drop policy if exists public_exams_admin_write on storage.objects;
create policy public_exams_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'public-exams' and public.is_admin()) with check (bucket_id = 'public-exams' and public.is_admin());

drop policy if exists public_exams_read on storage.objects;
create policy public_exams_read on storage.objects for select to anon, authenticated using (bucket_id = 'public-exams');

-- ⑥ 最初の管理者を登録（Supabaseの Authentication → Users で自分のアカウントを作ってから、メールアドレスを書き換えて実行）
-- insert into public.admins (user_id) select id from auth.users where email = 'ここに自分のメールアドレス';

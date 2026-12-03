create table public.oct_phone_messages (
  id uuid primary key,
  received_at timestamptz not null,
  sender text not null check (sender ~ '^\+[1-9][0-9]{6,14}$'),
  body text not null check (length(body) <= 4096),
  kind text not null check (kind in ('SMS','MMS')),
  attachments jsonb not null default '[]',
  pending_media boolean not null default false
);

alter table public.oct_phone_messages enable row level security;
revoke all on public.oct_phone_messages from public, anon, authenticated;
grant select on public.oct_phone_messages to authenticated;
grant select, insert, update on public.oct_phone_messages to service_role;
create policy "Phone AI admins can read incoming messages"
on public.oct_phone_messages for select to authenticated
using ((select private.is_oct_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('oct-phone-artwork', 'oct-phone-artwork', false, 5242880,
        array['image/jpeg','image/png','image/gif','image/webp','application/pdf']);

create policy "Phone AI admins can read MMS artwork"
on storage.objects for select to authenticated
using (bucket_id = 'oct-phone-artwork' and (select private.is_oct_admin()));
